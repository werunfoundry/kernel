/**
 * Tests for `kernel-draft` (decision 0050's run 1 as a command): a sealed
 * list, one template, the template's own text as compose. Dry by default;
 * `--scheduled` records `cron` / `system` (0089). Approval is not this
 * command.
 */

import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";

import { drizzle } from "drizzle-orm/node-postgres";
import { Client } from "pg";

import { checkValueOf, generateSecret } from "@werunfoundry/core/runtime/fingerprint";
import type { Database } from "@werunfoundry/core/runtime/run";
import { constituteList } from "@werunfoundry/relations/runtime/list";

const base = process.env.TEST_DATABASE_URL;
const database = `kernel_draft_bin_${process.pid}`;
const templateRoot = join(import.meta.dirname, "../../../template");
const command = join(import.meta.dirname, "draft.ts");
let admin: Client;
let client: Client;
let db: Database;
let url: string;
let cwd: string;
const SECRET = generateSecret();

before(async () => {
  cwd = mkdtempSync(join(tmpdir(), "kernel-draft-"));
  for (const entry of readdirSync(templateRoot)) if (entry !== ".sandbox-state.json" && entry !== "manifest.yaml") symlinkSync(join(templateRoot, entry), join(cwd, entry));
  writeFileSync(join(cwd, "manifest.yaml"), `${readFileSync(join(templateRoot, "manifest.yaml"), "utf8")}\nfingerprints:\n  writes: T1\n  versions:\n    - { label: T1, check: ${checkValueOf(SECRET)}, reason: "a test" }\n`);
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
  db = drizzle(client) as unknown as Database;
});

after(async () => {
  rmSync(cwd, { recursive: true, force: true });
  await client?.end();
  if (admin) {
    await admin.query(`drop database if exists ${database} with (force)`);
    await admin.end();
  }
});

const one = async (sql: string, params: unknown[] = []) => (await client.query(sql, params)).rows[0];

async function seed(): Promise<{ experimentId: string; templateId: string }> {
  const companyId = (await one("insert into relations.company (name, domain) values ('Open', 'open.example.com') returning id")).id as string;
  const personId = (await one("insert into relations.person (email, full_name, company_id) values ('ada@open.example.com', 'Ada', $1) returning id", [companyId])).id as string;
  const experimentId = (await one("insert into core.experiment (slug, type, hypothesis_ref, lane, status) values ('exp-draft-bin', 'campaign', 'https://example.com/h', 'reviewed', 'draft') returning id")).id as string;
  const templateId = (await one("insert into acquisition.template (experiment_id, variant, step, channel, subject, body) values ($1, 'a', 1, 'email', 'Hello', 'One.') returning id", [experimentId])).id as string;
  const listRun = (await one("insert into core.run (process_key, trigger, actor_type, actor_id, dry_run) values ('acquisition.list.constitute', 'cli', 'human', 'an operator', false) returning id")).id as string;
  await constituteList(db, { key: "the-list", query: { from: "hand" }, members: [{ personId }], actor: { type: "human", id: "an operator" }, runId: listRun });
  return { experimentId, templateId };
}

beforeEach(async () => {
  if (client) {
    await client.query("truncate acquisition.draft, acquisition.template, relations.list, relations.person, relations.company, core.experiment, core.run cascade");
  }
});

function run(args: string[]): Promise<{ status: number | null; out: string }> {
  const child = spawn(process.execPath, ["--import", import.meta.resolve("tsx"), command, ...args], {
    cwd,
    env: { ...process.env, DATABASE_URL: url, KERNEL_FINGERPRINT_T1: SECRET },
  });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (out += d));
  const stop = setTimeout(() => child.kill("SIGKILL"), 60_000);
  return new Promise((resolve) => child.on("close", (status) => (clearTimeout(stop), resolve({ status, out }))));
}

describe("kernel-draft", { skip: base ? false : "TEST_DATABASE_URL is not set" }, () => {
  it("dry, would propose for the sealed list's people, writes no draft, records cli and human", async () => {
    const { experimentId, templateId } = await seed();
    const r = await run(["--list", "the-list", "--experiment", experimentId, "--template", templateId, "--autonomy-after", "5"]);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /dry run/);
    assert.match(r.out, /would_propose/);
    assert.equal((await one("select count(*)::int as n from acquisition.draft")).n, 0);
    const [row] = (await client.query("select process_key, trigger, actor_type, dry_run from core.run where process_key = 'acquisition.draft'")).rows;
    assert.deepEqual(row, { process_key: "acquisition.draft", trigger: "cli", actor_type: "human", dry_run: true });
  });

  it("live with --scheduled, proposes and records cron and system", async () => {
    const { experimentId, templateId } = await seed();
    const r = await run(["--list", "the-list", "--experiment", experimentId, "--template", templateId, "--autonomy-after", "5", "--live", "--scheduled"]);
    assert.equal(r.status, 0, r.out);
    assert.equal((await one("select count(*)::int as n from acquisition.draft")).n, 1);
    const [row] = (await client.query("select trigger, actor_type, dry_run from core.run where process_key = 'acquisition.draft'")).rows;
    assert.deepEqual(row, { trigger: "cron", actor_type: "system", dry_run: false });
  });

  it("with --scheduled, keeps counts and omits person ids; without it, they print", async () => {
    const { experimentId, templateId } = await seed();
    const args = ["--list", "the-list", "--experiment", experimentId, "--template", templateId, "--autonomy-after", "5"];
    const hand = await run(args);
    assert.equal(hand.status, 0, hand.out);
    assert.match(hand.out, /drafted: 1/);
    assert.match(hand.out, /would_propose/);
    const personId = (await one("select id::text as id from relations.person")).id as string;
    assert.match(hand.out, new RegExp(personId));

    // Only the draft runs — truncate cascade would drop the sealed list.
    await client.query("delete from core.run where process_key = 'acquisition.draft'");
    const scheduled = await run([...args, "--scheduled"]);
    assert.equal(scheduled.status, 0, scheduled.out);
    assert.match(scheduled.out, /drafted: 1/);
    assert.equal(scheduled.out.includes(personId), false, scheduled.out);
  });

  it("the scheduled silence is peopleDetail: without it, --scheduled still prints person ids", async () => {
    const { experimentId, templateId } = await seed();
    const source = readFileSync(command, "utf8");
    const peopleGuard = "const peopleDetail = !flag(\"scheduled\");";
    assert.equal(source.split(peopleGuard).length, 2, "peopleDetail is the one guard");
    const unguarded = join(import.meta.dirname, `draft-people-${process.pid}.ts`);
    writeFileSync(unguarded, source.replace(peopleGuard, "const peopleDetail = true;"));
    try {
      const personId = (await one("select id::text as id from relations.person")).id as string;
      const child = spawn(process.execPath, ["--import", import.meta.resolve("tsx"), unguarded, "--list", "the-list", "--experiment", experimentId, "--template", templateId, "--autonomy-after", "5", "--scheduled"], {
        cwd,
        env: { ...process.env, DATABASE_URL: url, KERNEL_FINGERPRINT_T1: SECRET },
      });
      let out = "";
      child.stdout.on("data", (d) => (out += d));
      child.stderr.on("data", (d) => (out += d));
      const status = await new Promise<number | null>((resolve) => child.on("close", resolve));
      assert.equal(status, 0, out);
      assert.match(out, new RegExp(personId), "removing peopleDetail leaks person lines under --scheduled");
    } finally {
      rmSync(unguarded, { force: true });
    }
  });

  it("refuses before a run when a required flag is missing", async () => {
    const r = await run(["--list", "the-list"]);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /--list, --experiment, --template and --autonomy-after/);
    assert.equal((await one("select count(*)::int as n from core.run")).n, 0);
  });
});
