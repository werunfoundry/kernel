/**
 * Tests for the run recorder, against a real Postgres.
 *
 * A fake database here would test the fake. What is worth knowing is whether
 * the enum accepts the status, whether the timestamp lands, and whether the
 * insert returns the row the code assumes — none of which a mock can answer.
 *
 * Set TEST_DATABASE_URL to run them. They are skipped without it so that a
 * clone with no database still passes its suite; CI always sets it, so the
 * skip is a local convenience and never a silent hole.
 */

import { strict as assert } from "node:assert";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import { Client } from "pg";

import { run as runTable } from "../db/schema.js";
import type { Database, Finish } from "./run.js";
import { abandonRun, isRunSummary, openRun, withRun } from "./run.js";

const url = process.env.TEST_DATABASE_URL;
const migrations = join(import.meta.dirname, "../db/migrations");

let client: Client;
let db: Database;

// Top level, not inside a describe: one connection for the whole file, opened
// before the first test and closed after the last. A per-describe `after`
// closes it under the feet of the next one.
before(async () => {
  if (!url) return;
  client = new Client({ connectionString: url });
  await client.connect();
  // The schema under test, applied from the migration that ships — so this
  // fails too if the generated SQL ever stops being valid.
  await client.query("drop schema if exists core cascade");
  for (const file of readdirSync(migrations).filter((f) => f.endsWith(".sql")).sort()) {
    await client.query(readFileSync(join(migrations, file), "utf8"));
  }
  db = drizzle(client) as unknown as Database;
});

after(async () => {
  await client?.end();
});

const read = async (id: string) => {
  const rows = await db.select().from(runTable).where(eq(runTable.id, id));
  return rows[0];
};

describe("the run recorder", { skip: url ? false : "TEST_DATABASE_URL is not set" }, () => {
  it("opens a row and hands back a context pointing at it", async () => {
    const open = await openRun(db, {
      processKey: "test.open",
      trigger: "cli",
      actor: { type: "agent", id: "tester" },
      dryRun: true,
    });

    assert.equal(open.context.runId, open.id);
    assert.equal(open.context.dryRun, true);
    assert.deepEqual(open.context.actor, { type: "agent", id: "tester" });

    const row = await read(open.id);
    assert.equal(row?.status, "running");
    assert.equal(row?.dryRun, true);
    assert.equal(row?.actorId, "tester");
    assert.equal(row?.actorLabel, null);
    assert.equal(row?.finishedAt, null);
  });

  it("stores an optional actor label beside the id (0099)", async () => {
    const open = await openRun(db, {
      processKey: "test.label",
      trigger: "surface",
      actor: { type: "human", id: "user_example" },
      actorLabel: "ops@example.com",
      dryRun: false,
    });
    const row = await read(open.id);
    assert.equal(row?.actorId, "user_example");
    assert.equal(row?.actorLabel, "ops@example.com");
    await open.finish({ status: "succeeded" });
  });

  it("omits the actor id rather than carrying a null through the context", async () => {
    const open = await openRun(db, {
      processKey: "test.anonymous",
      trigger: "cron",
      actor: { type: "system" },
      dryRun: false,
    });
    assert.deepEqual(open.context.actor, { type: "system" });
    assert.equal((await read(open.id))?.actorId, null);
  });

  it("closes the row with an outcome and a time", async () => {
    const open = await openRun(db, {
      processKey: "test.finish",
      trigger: "manual",
      actor: { type: "human", id: "someone" },
      dryRun: false,
    });
    await open.finish({ status: "partial", error: "two of five senders were over quota" });

    const row = await read(open.id);
    assert.equal(row?.status, "partial");
    assert.match(row?.error ?? "", /over quota/);
    assert.ok(row?.finishedAt instanceof Date);
  });

  it("records a run reached as surface (0096)", async () => {
    // After the migrations applied in `before` — including ADD VALUE — so this
    // insert is not in the same transaction as that ADD.
    const open = await openRun(db, {
      processKey: "test.surface",
      trigger: "surface",
      actor: { type: "human", id: "someone" },
      dryRun: false,
    });
    assert.equal((await read(open.id))?.trigger, "surface");
    await open.finish({ status: "succeeded" });
  });

  it("keeps the first outcome when something finishes twice", async () => {
    const open = await openRun(db, {
      processKey: "test.twice",
      trigger: "cli",
      actor: { type: "system" },
      dryRun: false,
    });
    await open.finish({ status: "succeeded" });
    await open.finish({ status: "failed", error: "later confusion" });

    const row = await read(open.id);
    assert.equal(row?.status, "succeeded");
    assert.equal(row?.error, null);
  });

  it("stores a summary of numbers, including nested counts like companyPass.examined", async () => {
    const open = await openRun(db, {
      processKey: "test.summary.ok",
      trigger: "cron",
      actor: { type: "system" },
      dryRun: false,
    });
    const summary = { candidates: 10, kept: 3, companyPass: { examined: 5, kept: 2 } };
    await open.finish({ status: "succeeded", summary });

    const row = await read(open.id);
    assert.equal(row?.status, "succeeded");
    assert.deepEqual(row?.summary, summary);
  });

  it("refuses a summary that is not an object of numbers, and writes nothing", async () => {
    const open = await openRun(db, {
      processKey: "test.summary.refuse",
      trigger: "cli",
      actor: { type: "system" },
      dryRun: false,
    });
    // A string leaf is what would let a key leave through get_run (0091).
    const bad = { candidates: 10, address: "someone@example.com" } as unknown as Finish["summary"];
    await assert.rejects(
      open.finish({ status: "succeeded", summary: bad }),
      /Finish\.summary must be an object of numbers, recursively/,
    );

    const row = await read(open.id);
    assert.equal(row?.status, "running");
    assert.equal(row?.finishedAt, null);
    assert.equal(row?.summary, null);
  });
});

describe("isRunSummary — counts only by construction", () => {
  it("accepts nested objects of finite numbers", () => {
    assert.equal(isRunSummary({ candidates: 1, companyPass: { examined: 2 } }), true);
    assert.equal(isRunSummary({}), true);
  });

  it("refuses a string leaf, an array, a boolean, NaN, and a non-object root", () => {
    // Contre-témoin: without the recursive number check these would pass a
    // bare `typeof === "object"` gate and land in the column get_run returns.
    assert.equal(isRunSummary({ address: "someone@example.com" }), false);
    assert.equal(isRunSummary({ companyPass: { examined: "5" } }), false);
    assert.equal(isRunSummary({ kept: [1, 2] }), false);
    assert.equal(isRunSummary({ ok: true }), false);
    assert.equal(isRunSummary({ n: Number.NaN }), false);
    assert.equal(isRunSummary([]), false);
    assert.equal(isRunSummary(null), false);
    assert.equal(isRunSummary(3), false);
  });
});

describe("withRun", { skip: url ? false : "TEST_DATABASE_URL is not set" }, () => {
  const input = (processKey: string) =>
    ({ processKey, trigger: "cli", actor: { type: "system" }, dryRun: false }) as const;

  it("closes a run that returns", async () => {
    let id = "";
    const value = await withRun(db, input("test.with.ok"), async (ctx) => {
      id = ctx.runId;
      return 42;
    });
    assert.equal(value, 42);
    assert.equal((await read(id))?.status, "succeeded");
  });

  it("records a throw as failed, and rethrows it", async () => {
    let id = "";
    await assert.rejects(
      withRun(db, input("test.with.throw"), async (ctx) => {
        id = ctx.runId;
        throw new Error("the provider said no");
      }),
      /the provider said no/,
    );
    const row = await read(id);
    assert.equal(row?.status, "failed");
    assert.match(row?.error ?? "", /the provider said no/);
  });

  it("records an abort as cancelled, because someone asked for it", async () => {
    const controller = new AbortController();
    let id = "";
    await assert.rejects(
      withRun(db, { ...input("test.with.abort"), signal: controller.signal }, async (ctx) => {
        id = ctx.runId;
        controller.abort();
        const error = new Error("stopped");
        error.name = "AbortError";
        throw error;
      }),
    );
    assert.equal((await read(id))?.status, "cancelled");
  });

  it("abandons a run the host left running, and does not call it cancelled", async () => {
    const open = await openRun(db, input("test.abandon"));
    await abandonRun(db, { runId: open.id, reason: "the host died; nobody stopped the work" });
    const row = await read(open.id);
    assert.equal(row?.status, "abandoned");
    assert.equal(row?.error, "the host died; nobody stopped the work");
    await assert.rejects(abandonRun(db, { runId: open.id, reason: "again" }), /not running/);
  });
});
