/**
 * Tests for `kernel-enrol --scheduled` (decision 0089): the flag is what
 * records `cron` / `system`. The witness runs with it; the counter-witness
 * removes only that ternary, and the same `--scheduled` then records `cli` /
 * `human`.
 *
 * The root is a throwaway one linked to the template's files. The list is
 * sealed by hand in the test database; approval is already on the draft —
 * this file only measures the attribution flag.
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
const database = `kernel_enrol_bin_${process.pid}`;
const template = join(import.meta.dirname, "../../../template");
const command = join(import.meta.dirname, "enrol.ts");
const guard = 'trigger: flag("scheduled") ? "cron" : "cli",\n        actor: { type: flag("scheduled") ? "system" : "human" },';
const unguardedAttribution = 'trigger: "cli",\n        actor: { type: "human" },';
const peopleGuard = "const peopleDetail = !flag(\"scheduled\");";
const unguardedPeople = "const peopleDetail = true;";
let admin: Client;
let client: Client;
let db: Database;
let url: string;
let cwd: string;
const SECRET = generateSecret();

before(async () => {
  cwd = mkdtempSync(join(tmpdir(), "kernel-enrol-"));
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
  db = drizzle(client) as unknown as Database;
});

after(async () => {
  rmSync(cwd, { recursive: true, force: true });
  rmSync(join(import.meta.dirname, `enrol-unguarded-${process.pid}.ts`), { force: true });
  await client?.end();
  if (admin) {
    await admin.query(`drop database if exists ${database} with (force)`);
    await admin.end();
  }
});

const one = async (sql: string, params: unknown[] = []) => (await client.query(sql, params)).rows[0];

/** A sealed list of one person with an approved draft, for a solicited dry enrolment. */
async function seed(): Promise<{ experimentId: string }> {
  const companyId = (await one("insert into relations.company (name, domain) values ('Open', 'open.example.com') returning id")).id as string;
  const personId = (await one("insert into relations.person (email, full_name, company_id) values ('ada@open.example.com', 'Ada', $1) returning id", [companyId])).id as string;
  const experimentId = (await one("insert into core.experiment (slug, type, hypothesis_ref, lane, status) values ('exp-enrol-bin', 'campaign', 'https://example.com/h', 'reviewed', 'running') returning id")).id as string;
  const templateId = (await one("insert into acquisition.template (experiment_id, variant, step, channel, subject, body) values ($1, 'a', 1, 'email', 'Hello', 'One.') returning id", [experimentId])).id as string;
  await one(
    "insert into acquisition.draft (experiment_id, person_id, template_id, step, state, rendered_subject, rendered_body, actor_type, actor_id, decided_by, decided_at) values ($1, $2, $3, 1, 'approved', 'Hello', 'One.', 'human', 'an operator', 'an operator', now())",
    [experimentId, personId, templateId],
  );
  const listRun = (await one("insert into core.run (process_key, trigger, actor_type, actor_id, dry_run) values ('acquisition.list.constitute', 'cli', 'human', 'an operator', false) returning id")).id as string;
  await constituteList(db, { key: "the-list", query: { from: "hand" }, members: [{ personId }], actor: { type: "human", id: "an operator" }, runId: listRun });
  return { experimentId };
}

beforeEach(async () => {
  rmSync(join(cwd, ".sandbox-state.json"), { force: true });
  if (client) {
    await client.query(
      "truncate acquisition.enrolment_skip, acquisition.enrolment, acquisition.draft, acquisition.template, relations.list, relations.person, relations.company, core.experiment, core.run cascade",
    );
  }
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

describe("kernel-enrol --scheduled", { skip: base ? false : "TEST_DATABASE_URL is not set" }, () => {
  it("records cron and system with --scheduled, and cli and human without it", async () => {
    const { experimentId } = await seed();
    const args = ["--sequence", "welcome", "--channel", "email", "--max-age", "60", "--list", "the-list", "--experiment", experimentId, "--solicited"];

    const scheduled = await run([...args, "--scheduled"]);
    assert.equal(scheduled.status, 0, scheduled.out);
    const [asSchedule] = (
      await client.query("select trigger, actor_type from core.run where process_key = 'acquisition.enrol.welcome' order by started_at desc limit 1")
    ).rows;
    assert.deepEqual(asSchedule, { trigger: "cron", actor_type: "system" });

    await client.query("delete from core.run where process_key = 'acquisition.enrol.welcome'");
    const hand = await run(args);
    assert.equal(hand.status, 0, hand.out);
    const [asCli] = (await client.query("select trigger, actor_type from core.run where process_key = 'acquisition.enrol.welcome'")).rows;
    assert.deepEqual(asCli, { trigger: "cli", actor_type: "human" });
  });

  it("the scheduled attribution is the ternary: without it, --scheduled still records cli and human", async () => {
    const { experimentId } = await seed();
    const source = readFileSync(command, "utf8");
    assert.equal(source.split(guard).length, 2, "the scheduled attribution is the one guard");
    const unguarded = join(import.meta.dirname, `enrol-unguarded-${process.pid}.ts`);
    writeFileSync(unguarded, source.replace(guard, unguardedAttribution));
    try {
      const r = await run(
        ["--sequence", "welcome", "--channel", "email", "--max-age", "60", "--list", "the-list", "--experiment", experimentId, "--solicited", "--scheduled"],
        { file: unguarded },
      );
      assert.equal(r.status, 0, r.out);
      const [row] = (await client.query("select trigger, actor_type from core.run where process_key = 'acquisition.enrol.welcome'")).rows;
      assert.deepEqual(row, { trigger: "cli", actor_type: "human" }, "removing the ternary ignores --scheduled");
    } finally {
      rmSync(unguarded, { force: true });
    }
  });

  it("with --scheduled, keeps accounts and omits person identifiers; without it, they print", async () => {
    const { experimentId } = await seed();
    const args = ["--sequence", "welcome", "--channel", "email", "--max-age", "60", "--list", "the-list", "--experiment", experimentId, "--solicited"];
    const hand = await run(args);
    assert.equal(hand.status, 0, hand.out);
    assert.match(hand.out, /protected accounts read:/);
    assert.match(hand.out, /ada@open\.example\.com/);

    await client.query("delete from core.run where process_key = 'acquisition.enrol.welcome'");
    const scheduled = await run([...args, "--scheduled"]);
    assert.equal(scheduled.status, 0, scheduled.out);
    assert.match(scheduled.out, /protected accounts read:/);
    assert.equal(/ada@open\.example\.com/.test(scheduled.out), false, scheduled.out);
  });

  it("the scheduled silence is peopleDetail: without it, --scheduled still prints person identifiers", async () => {
    const { experimentId } = await seed();
    const source = readFileSync(command, "utf8");
    assert.equal(source.split(peopleGuard).length, 2, "peopleDetail is the one guard");
    const unguarded = join(import.meta.dirname, `enrol-people-${process.pid}.ts`);
    writeFileSync(unguarded, source.replace(peopleGuard, unguardedPeople));
    try {
      const r = await run(
        ["--sequence", "welcome", "--channel", "email", "--max-age", "60", "--list", "the-list", "--experiment", experimentId, "--solicited", "--scheduled"],
        { file: unguarded },
      );
      assert.equal(r.status, 0, r.out);
      assert.match(r.out, /ada@open\.example\.com/, "removing peopleDetail leaks person lines under --scheduled");
    } finally {
      rmSync(unguarded, { force: true });
    }
  });
});
