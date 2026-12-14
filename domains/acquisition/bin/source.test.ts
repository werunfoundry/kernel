/**
 * Tests for `kernel-source --scheduled` (decision 0089): the flag is what
 * records `cron` / `system`. The witness runs with it; the counter-witness
 * removes only that ternary, and the same `--scheduled` then records `cli` /
 * `human`.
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
const guard = 'trigger: flag("scheduled") ? "cron" : "cli",\n          actor: { type: flag("scheduled") ? "system" : "human" },';
const unguardedAttribution = 'trigger: "cli",\n          actor: { type: "human" },';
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
  rmSync(join(import.meta.dirname, `source-unguarded-${process.pid}.ts`), { force: true });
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
});
