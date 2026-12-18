/**
 * Tests for verify.
 *
 * Nothing injected. Each test builds an instance on disk, with a real
 * `node_modules` holding the kernel's domains and the instance's own `pg` and
 * `drizzle-orm`, points it at a provider that answers over HTTP, and lets
 * verify open and close a real run in a real database (CLAUDE.md §5: a test
 * that injects what it should cross must also cross it).
 *
 * The database is created for this file and dropped after it. `node --test`
 * runs files in parallel, and the run recorder's tests drop the core schema
 * when they start.
 */

import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";

import { Client } from "pg";

import { journalHashes } from "./catalog.js";
import { checkValueOf, generateSecret } from "./fingerprint.js";
import { verify } from "./verify.js";

const base = process.env.TEST_DATABASE_URL;
const kernel = join(import.meta.dirname, "../..");
const made: string[] = [];
const database = `kernel_verify_${process.pid}`;
let url = "";
let admin: Client;
let server: Server;
let port = 0;
const calls: { path: string; runId: string | undefined }[] = [];

before(async () => {
  if (!base) return;
  admin = new Client({ connectionString: base });
  await admin.connect();
  await admin.query(`create database ${database}`);
  const target = new URL(base);
  target.pathname = `/${database}`;
  url = target.toString();

  const db = new Client({ connectionString: url });
  await db.connect();
  // Apply every layer the instances may enable, and record the hashes the
  // catalog guard compares — applying SQL alone leaves bookkeeping empty.
  await db.query("create schema if not exists drizzle");
  for (const layer of ["core", "relations", "acquisition"] as const) {
    const dir =
      layer === "core"
        ? join(kernel, "core/db/migrations")
        : join(kernel, "domains", layer, "db/migrations");
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
      await db.query(readFileSync(join(dir, file), "utf8"));
    }
    await db.query(
      `create table if not exists drizzle.__migrations_${layer} (id serial primary key, hash text not null, created_at bigint)`,
    );
    for (const entry of journalHashes(dir)) {
      await db.query(`insert into drizzle.__migrations_${layer} (hash, created_at) values ($1, $2)`, [
        entry.hash,
        entry.when,
      ]);
    }
  }
  await db.end();

  server = createServer(async (req, res) => {
    calls.push({ path: req.url ?? "", runId: req.headers["x-run-id"] as string | undefined });
    if (req.url?.startsWith("/sever")) {
      // The database drops verify's connection mid-run, from its own side —
      // the way a suspended compute does. The Pool must replace that socket
      // so the finish can still write.
      await admin.query(
        "select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()",
        [database],
      );
      // Long enough for the termination to reach the idle client while verify
      // waits on this response. Without a pool "error" listener that event
      // would kill the process; with one, the next checkout opens another.
      await new Promise((r) => setTimeout(r, 200));
    }
    res.statusCode = req.url?.startsWith("/down") ? 503 : 200;
    res.setHeader("content-type", "application/json");
    res.end("{}");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
});

after(async () => {
  server?.close();
  if (admin) {
    await admin.query(`drop database if exists ${database} with (force)`);
    await admin.end();
  }
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/** An adapter that probes `path` on the test provider, carrying the run id. */
const probing = (path: string) => `
export default ({ options }) => ({
  provider: "fixture",
  async probe(ctx) {
    const r = await fetch(options.baseUrl + "${path}", { headers: { "x-run-id": ctx.runId } });
    return r.ok ? { ok: true, value: undefined }
                : { ok: false, error: { code: "unavailable", message: "upstream " + r.status, retryable: true } };
  },
});
`;

/**
 * An instance on disk; `driver: false` leaves out pg and drizzle-orm. `truths`
 * are files under `truths/`; giving any enables `acquisition`, which declares a kind.
 */
function instance(
  adapter: string,
  {
    driver = true,
    truths = {} as Record<string, string>,
    truthsDir = "folder" as "folder" | "absent" | "file",
    /** More bindings, each with its adapter file: `[line, file name, body]`. */
    more = [] as [string, string, string][],
  } = {},
): string {
  const root = mkdtempSync(join(tmpdir(), "verify-"));
  made.push(root);
  const link = (name: string, to: string) => {
    const at = join(root, "node_modules", name);
    mkdirSync(dirname(at), { recursive: true });
    symlinkSync(to, at, "dir");
  };
  link("@werunfoundry/core", join(kernel, "core"));
  link("@werunfoundry/relations", join(kernel, "domains/relations"));
  link("@werunfoundry/acquisition", join(kernel, "domains/acquisition"));
  const domains = Object.keys(truths).length ? "[relations, acquisition]" : "[relations]";
  if (truthsDir === "folder") mkdirSync(join(root, "truths"));
  if (truthsDir === "file") writeFileSync(join(root, "truths"), "not a folder\n");
  for (const [name, body] of Object.entries(truths)) writeFileSync(join(root, "truths", name), body);
  // The template's own copies: the ones an instance installs.
  if (driver) {
    link("pg", join(kernel, "template/node_modules/pg"));
    link("drizzle-orm", join(kernel, "template/node_modules/drizzle-orm"));
  }
  writeFileSync(
    join(root, "manifest.yaml"),
    [
      "instance: test",
      "truthsDir: truths",
      `enabledDomains: ${domains}`,
      "providers:",
      `  - { contract: crm, adapter: ./adapter.mjs, env: [], options: { baseUrl: "http://127.0.0.1:${port}" } }`,
      ...more.map(([line]) => line),
      // The register's version that writes (0058): an instance declares one.
      "fingerprints:",
      "  writes: T1",
      "  versions:",
      `    - { label: T1, check: ${checkValueOf(SECRET)}, reason: "a test" }`,
      "",
    ].join("\n"),
  );
  writeFileSync(join(root, "adapter.mjs"), adapter);
  for (const [, name, body] of more) writeFileSync(join(root, name), body);
  return root;
}

const SECRET = generateSecret();

async function run(root: string, env: Record<string, string> = { DATABASE_URL: url, KERNEL_FINGERPRINT_T1: SECRET }) {
  const lines: string[] = [];
  const code = await verify({ root, env, say: (l) => lines.push(l) });
  return { code, said: lines.join("\n") };
}

const row = async (said: string) => {
  const id = said.match(/run: ([0-9a-f-]{36}) opened/)?.[1];
  assert.ok(id, `no run opened:\n${said}`);
  const db = new Client({ connectionString: url });
  await db.connect();
  const { rows } = await db.query("select status, dry_run, actor_id, error from core.run where id = $1", [id]);
  await db.end();
  return { id, ...rows[0] };
};

const countRuns = async () => {
  const db = new Client({ connectionString: url });
  await db.connect();
  const { rows } = await db.query("select count(*)::int as n from core.run");
  await db.end();
  return rows[0].n as number;
};

describe("verify", { skip: base ? false : "TEST_DATABASE_URL is not set" }, () => {
  it("says a sequence in the order its sources are asked, per kind (0030)", async () => {
    const source = (name: string, finds: string[]): [string, string, string] => [
      `  - { contract: enrichment, adapter: ./${name}.mjs, env: [] }`,
      `${name}.mjs`,
      `export default () => ({ provider: "${name}", finds: ${JSON.stringify(finds)} });\n`,
    ];
    const forward = await run(instance(probing("/up"), { more: [source("first", ["email"]), source("second", ["email", "social_profile_handle"])] }));
    assert.match(forward.said, /enrichment in sequence — email: first → second; social_profile_handle: second/);
    const backward = await run(instance(probing("/up"), { more: [source("second", ["email", "social_profile_handle"]), source("first", ["email"])] }));
    assert.match(backward.said, /enrichment in sequence — email: second → first; social_profile_handle: second/);
  });

  it("makes the round trip: a dry run opened, the provider probed with its id, the run closed", async () => {
    const { code, said } = await run(instance(probing("/up")));
    assert.equal(code, 0, said);
    const r = await row(said);
    assert.deepEqual([r.status, r.dry_run, r.actor_id], ["succeeded", true, "verify"]);
    assert.ok(calls.some((c) => c.path === "/up" && c.runId === r.id), "the provider never saw the run's id");
    assert.match(said, /This configuration is real\./);
  });

  it("records a probe that fails, and says the configuration is not real", async () => {
    const { code, said } = await run(instance(probing("/down")));
    assert.equal(code, 1);
    const r = await row(said);
    assert.equal(r.status, "failed");
    assert.match(r.error, /crm: unavailable/);
    assert.match(said, /plausible, not real/);
  });

  it("closes the run after the server drops the idle connection", async () => {
    // `/sever` terminates every backend on this database mid-probe. A single
    // Client stayed not queryable; a Pool of one replaces the socket, so the
    // finish lands.
    const { code, said } = await run(instance(probing("/sever")));
    assert.equal(code, 0, said);
    assert.match(said, /closed, succeeded/);
    assert.equal((await row(said)).status, "succeeded");
  });

  it("reports a run it could not close, closes its connection, and does not throw", async () => {
    // Finish must fail for a reason other than a dropped socket: the Pool
    // recovers from that. A trigger that refuses every update is that reason,
    // and the row is still there to read.
    const planted = new Client({ connectionString: url });
    await planted.connect();
    await planted.query(`
      create function core.refuse_finish() returns trigger language plpgsql as $$
      begin
        raise exception 'finish refused';
      end;
      $$;
      create trigger refuse_finish before update on core.run
        for each row execute function core.refuse_finish();
    `);
    try {
      const { code, said } = await run(instance(probing("/up")));
      assert.equal(code, 1);
      assert.match(said, /could not be closed/);
      assert.equal((await row(said)).status, "running");
    } finally {
      await planted.query(`
        drop trigger if exists refuse_finish on core.run;
        drop function if exists core.refuse_finish();
      `);
      await planted.end();
    }
  });

  it("does not report an adapter without a probe as healthy", async () => {
    const { code, said } = await run(instance("export default () => ({ provider: 'fixture' });\n"));
    assert.equal(code, 0, said);
    assert.match(said, /offers no probe/);
    assert.match(said, /Not probed: crm\./);
    assert.doesNotMatch(said, /This configuration is real/);
  });

  it("opens nothing when boot refuses", async () => {
    const root = instance(probing("/up"));
    writeFileSync(join(root, "manifest.yaml"), "instance: test\ntruthsDir: t\nenabledDomains: [nowhere]\nproviders: []\n");
    const before = await countRuns();
    const { code, said } = await run(root);
    assert.equal(code, 1);
    assert.match(said, /boot: refused/);
    assert.equal(await countRuns(), before);
  });

  it("says where a run would go when there is no database", async () => {
    const { code, said } = await run(instance(probing("/up")), { KERNEL_FINGERPRINT_T1: SECRET });
    assert.equal(code, 1);
    assert.match(said, /DATABASE_URL is not set/);
  });

  it("refuses a truth no enabled domain understands, and still makes the round trip", async () => {
    const { code, said } = await run(
      instance(probing("/up"), {
        truths: { "odd.yaml": "key: odd\nkind: horoscope\nowner: ops\nvalidatedAt: \"2026-01-01\"\n" },
      }),
    );
    assert.equal(code, 1);
    assert.match(said, /no enabled domain declares the truth kind "horoscope"/);
    assert.match(said, /truths: 0 loaded, 1 refused/);
    const r = await row(said);
    assert.equal(r.status, "failed");
    assert.match(r.error, /truths: 1 refused/);
  });

  it("warns about a stale truth and does not fail on it", async () => {
    const { code, said } = await run(
      instance(probing("/up"), {
        truths: { "icp.yaml": "key: old\nkind: icp\nowner: ops\nvalidatedAt: \"2020-01-01\"\n" },
      }),
    );
    assert.equal(code, 0, said);
    assert.match(said, /! truths\/icp\.yaml:validatedAt/);
    assert.match(said, /truths: 1 loaded$/m);
    assert.match(said, /entries: 0 loaded$/m);
  });

  it("loads a said entry beside a claim, and refuses an invalid entry", async () => {
    const entry = [
      "id: said-1",
      "form: finding",
      "by: ops",
      'at: "2026-03-15"',
      "text: A said sentence deposited beside a claim.",
      "",
    ].join("\n");
    const ok = await run(
      instance(probing("/up"), {
        truths: {
          "icp.yaml": 'key: x\nkind: icp\nowner: ops\nvalidatedAt: "2026-01-01"\n',
          "said.entry.yaml": entry,
        },
      }),
    );
    assert.equal(ok.code, 0, ok.said);
    assert.match(ok.said, /truths: 1 loaded$/m);
    assert.match(ok.said, /entries: 1 loaded$/m);

    const bad = await run(
      instance(probing("/up"), {
        truths: {
          "icp.yaml": 'key: x\nkind: icp\nowner: ops\nvalidatedAt: "2026-01-01"\n',
          "bad.entry.yaml": 'id: bad\nform: finding\nby: ops\nat: "2026-03-15"\n',
        },
      }),
    );
    assert.equal(bad.code, 1);
    assert.match(bad.said, /entries: 0 loaded, 1 refused/);
    const r = await row(bad.said);
    assert.equal(r.status, "failed");
    assert.match(r.error, /entries: 1 refused/);
  });

  it("warns about a truths directory that does not exist, and does not fail on it", async () => {
    const { code, said } = await run(instance(probing("/up"), { truthsDir: "absent" }));
    assert.equal(code, 0, said);
    assert.match(said, /! truths\n\s+does not exist/);
    assert.match(said, /truths: 0 loaded$/m);
  });

  it("refuses a truths directory that cannot be read", async () => {
    const { code, said } = await run(instance(probing("/up"), { truthsDir: "file" }));
    assert.equal(code, 1);
    assert.match(said, /✖ truths\n\s+cannot be listed/);
  });

  it("uses the instance's driver, and says so when the instance has none", async () => {
    const { code, said } = await run(instance(probing("/up"), { driver: false }));
    assert.equal(code, 1);
    assert.match(said, /add both to its dependencies/);
  });
});
