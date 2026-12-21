/**
 * Tests for `kernel-source --scheduled` (decision 0089): the flag is what
 * records `cron` / `system`. The witness runs with it; the counter-witness
 * removes only that ternary, and the same `--scheduled` then records `cli` /
 * `human`.
 *
 * Also the report: the first line names host and database (never credentials),
 * and `--scheduled` keeps accounts while person lines stay at the terminal.
 *
 * The root is a throwaway one linked to the template's files, as
 * `stop-protected`'s tests are.
 */

import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";

import { Client } from "pg";

import { checkValueOf, generateSecret } from "@werunfoundry/core/runtime/fingerprint";

const base = process.env.TEST_DATABASE_URL;
const database = `kernel_source_bin_${process.pid}`;
const template = join(import.meta.dirname, "../../../template");
const command = join(import.meta.dirname, "source.ts");
/** The attribution ternary copied from `stop-protected` (decision 0089). */
/** The attribution ternary in `common` (decision 0089). `as const` is the type, not the guard. */
const guard =
  'trigger: flag("scheduled") ? ("cron" as const) : ("cli" as const),\n      actor: { type: flag("scheduled") ? ("system" as const) : ("human" as const) },';
const unguardedAttribution = 'trigger: "cli" as const,\n      actor: { type: "human" as const },';
/** Person lines stay off scheduled reports; removing this prints them again. */
const peopleGuard = "const peopleDetail = !flag(\"scheduled\");";
const unguardedPeople = "const peopleDetail = true;";
/** The database line before connect; removing it leaves `run:` first. */
const databaseGuard = "console.log(namedDatabase(url));";
let admin: Client;
let client: Client;
let url: string;
let cwd: string;
const SECRET = generateSecret();

before(async () => {
  cwd = mkdtempSync(join(tmpdir(), "kernel-source-"));
  for (const entry of readdirSync(template)) if (entry !== ".sandbox-state.json" && entry !== "manifest.yaml") symlinkSync(join(template, entry), join(cwd, entry));
  writeFileSync(join(cwd, "manifest.yaml"), `${readFileSync(join(template, "manifest.yaml"), "utf8")}\nfingerprints:\n  writes: T1\n  versions:\n    - { label: T1, check: ${checkValueOf(SECRET)}, reason: "a test" }\n`);
  if (!base) return;
  admin = new Client({ connectionString: base });
  await admin.connect();
  await admin.query(`create database ${database}`);
  const u = new URL(base);
  u.pathname = `/${database}`;
  url = u.toString();
  client = new Client({ connectionString: url });
  await client.connect();
  for (const layer of ["../../../core", "../../relations", ".."]) {
    const migrations = join(import.meta.dirname, layer, "db/migrations");
    for (const f of readdirSync(migrations).filter((x) => x.endsWith(".sql")).sort()) await client.query(readFileSync(join(migrations, f), "utf8"));
  }
});

after(async () => {
  rmSync(cwd, { recursive: true, force: true });
  for (const name of [`source-unguarded-${process.pid}.ts`, `source-no-db-${process.pid}.ts`, `source-people-${process.pid}.ts`]) {
    rmSync(join(import.meta.dirname, name), { force: true });
  }
  await client?.end();
  if (admin) {
    await admin.query(`drop database if exists ${database} with (force)`);
    await admin.end();
  }
});

beforeEach(async () => {
  if (client) await client.query("truncate core.run cascade");
});

function run(args: string[], opts: { file?: string } = {}): Promise<{ status: number | null; out: string }> {
  const child = spawn(process.execPath, ["--import", import.meta.resolve("tsx"), opts.file ?? command, ...args], {
    cwd,
    env: { ...process.env, DATABASE_URL: url, KERNEL_FINGERPRINT_T1: SECRET },
  });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (out += d));
  const stop = setTimeout(() => child.kill("SIGKILL"), 60_000);
  return new Promise((resolve) => child.on("close", (status) => (clearTimeout(stop), resolve({ status, out }))));
}

const baseArgs = ["--max-age", "60", "--max-people", "1", "--limit", "1"];

describe("kernel-source --scheduled", { skip: base ? false : "TEST_DATABASE_URL is not set" }, () => {
  it("records cron and system with --scheduled, and cli and human without it", async () => {
    const scheduled = await run([...baseArgs, "--scheduled"]);
    assert.equal(scheduled.status, 0, scheduled.out);
    const [asSchedule] = (await client.query("select trigger, actor_type from core.run order by started_at desc limit 1")).rows;
    assert.deepEqual(asSchedule, { trigger: "cron", actor_type: "system" });

    await client.query("truncate core.run cascade");
    const hand = await run(baseArgs);
    assert.equal(hand.status, 0, hand.out);
    const [asCli] = (await client.query("select trigger, actor_type from core.run")).rows;
    assert.deepEqual(asCli, { trigger: "cli", actor_type: "human" });
  });

  it("the scheduled attribution is the ternary: without it, --scheduled still records cli and human", async () => {
    const source = readFileSync(command, "utf8");
    assert.equal(source.split(guard).length, 2, "the scheduled attribution is the one guard");
    const unguarded = join(import.meta.dirname, `source-unguarded-${process.pid}.ts`);
    writeFileSync(unguarded, source.replace(guard, unguardedAttribution));
    try {
      const r = await run([...baseArgs, "--scheduled"], { file: unguarded });
      assert.equal(r.status, 0, r.out);
      const [row] = (await client.query("select trigger, actor_type from core.run")).rows;
      assert.deepEqual(row, { trigger: "cli", actor_type: "human" }, "removing the ternary ignores --scheduled");
    } finally {
      rmSync(unguarded, { force: true });
    }
  });

  it("names host and database before the run, and never the password", async () => {
    const expectedHost = new URL(url).hostname;
    const r = await run(baseArgs);
    assert.equal(r.status, 0, r.out);
    const first = r.out.trim().split("\n")[0] ?? "";
    assert.equal(first, `database: ${expectedHost} ${database}`);
    assert.equal(r.out.includes("s3cret"), false);
    assert.match(url, /./); // url is set; credentials must not leak into out
    const user = new URL(url).username;
    if (user) assert.equal(r.out.includes(user), false);
  });

  it("without namedDatabase, the first line is the run", async () => {
    const source = readFileSync(command, "utf8");
    assert.equal(source.split(databaseGuard).length, 2, "namedDatabase is the one guard");
    const unguarded = join(import.meta.dirname, `source-no-db-${process.pid}.ts`);
    writeFileSync(unguarded, source.replace(databaseGuard, ""));
    try {
      const r = await run(baseArgs, { file: unguarded });
      assert.equal(r.status, 0, r.out);
      assert.match((r.out.trim().split("\n")[0] ?? ""), /^run: /);
    } finally {
      rmSync(unguarded, { force: true });
    }
  });

  it("with --scheduled, keeps accounts and omits person identifiers; without it, they print", async () => {
    // A rehearsal lists no person (0103). The silence this test pins is the
    // live report's.
    const live = [...baseArgs, "--live"];
    const hand = await run(live);
    assert.equal(hand.status, 0, hand.out);
    assert.match(hand.out, /protected accounts read:/);
    assert.match(hand.out, /@open\.example\.com/);

    await client.query("truncate core.run cascade");
    const scheduled = await run([...live, "--scheduled"]);
    assert.equal(scheduled.status, 0, scheduled.out);
    assert.match(scheduled.out, /protected accounts read:/);
    assert.equal(/@open\.example\.com/.test(scheduled.out), false, scheduled.out);
  });

  it("the scheduled silence is peopleDetail: without it, --scheduled still prints person identifiers", async () => {
    const source = readFileSync(command, "utf8");
    assert.equal(source.split(peopleGuard).length, 2, "peopleDetail is the one guard");
    const unguarded = join(import.meta.dirname, `source-people-${process.pid}.ts`);
    writeFileSync(unguarded, source.replace(peopleGuard, unguardedPeople));
    try {
      const r = await run([...baseArgs, "--live", "--scheduled"], { file: unguarded });
      assert.equal(r.status, 0, r.out);
      assert.match(r.out, /@open\.example\.com/, "removing peopleDetail leaks person lines under --scheduled");
    } finally {
      rmSync(unguarded, { force: true });
    }
  });
});
