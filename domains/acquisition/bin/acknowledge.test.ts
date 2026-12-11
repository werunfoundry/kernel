/**
 * Tests for `kernel-acknowledge` (decisions 0034, 0068), run as a person runs
 * it: the command itself, as a process, against a real database — without a
 * terminal, and inside one (`script` gives it a pseudo-terminal, and what is
 * typed goes in on it).
 *
 * The confirmation compares the id, not the kind named in the question. The
 * witness is that the id writes and `customer <id>` does not. The
 * counter-witness removes only that comparison: the same `customer <id>`
 * then writes, and a run without a terminal still writes nothing.
 */

import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";

import { Client } from "pg";

const base = process.env.TEST_DATABASE_URL;
const database = `kernel_acknowledge_bin_${process.pid}`;
// Run from the package, as an instance runs it from its root: pg and drizzle-orm resolve from here.
const cwd = join(import.meta.dirname, "..");
const command = join(import.meta.dirname, "acknowledge.ts");
const guard = "return typed.trim() === id;";
let admin: Client;
let client: Client;
let url: string;

before(async () => {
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
    for (const f of readdirSync(migrations).filter((x) => x.endsWith(".sql")).sort()) {
      await client.query(readFileSync(join(migrations, f), "utf8"));
    }
  }
});

after(async () => {
  rmSync(join(import.meta.dirname, `acknowledge-unguarded-${process.pid}.ts`), { force: true });
  await client?.end();
  if (admin) {
    await admin.query(`drop database if exists ${database} with (force)`);
    await admin.end();
  }
});

beforeEach(async () => {
  if (client) await client.query("truncate acquisition.protection_acknowledgement, core.run cascade");
});

const count = async (table: string) => (await client.query(`select count(*)::int as n from ${table}`)).rows[0].n as number;
const quote = (a: string) => `'${a.replace(/'/g, `'\\''`)}'`;

/** The command as a process. `terminal` runs it on a pseudo-terminal; `typed` is what the person types. */
function run(args: string[], opts: { file?: string; terminal?: boolean; typed?: string } = {}): Promise<{ status: number | null; out: string }> {
  const argv = [process.execPath, "--import", "tsx", opts.file ?? command, ...args];
  const child = opts.terminal
    ? spawn("script", ["-qec", argv.map(quote).join(" "), "/dev/null"], { cwd, env: { ...process.env, DATABASE_URL: url } })
    : spawn(argv[0]!, argv.slice(1), { cwd, env: { ...process.env, DATABASE_URL: url } });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (out += d));
  child.stdin.end(opts.typed ?? "");
  // A command left waiting — on a confirmation nobody will type — is stopped, and reads as a failure.
  const stop = setTimeout(() => child.kill("SIGKILL"), 20_000);
  return new Promise((resolve) => child.on("close", (status) => (clearTimeout(stop), resolve({ status, out }))));
}

const customer = ["--customer", "cus_example", "--note", "may stay uncovered", "--by", "an operator"];
const account = ["--account", "acct_example", "--note", "may stay unmatched", "--by", "an operator"];

describe("kernel-acknowledge", { skip: base ? false : "TEST_DATABASE_URL is not set" }, () => {
  it("writes nothing without a terminal, even when the id is piped in", async () => {
    const r = await run(customer, { typed: "cus_example\n" });
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /a person acknowledges, at a terminal\. Nothing was written/);
    assert.deepEqual([await count("acquisition.protection_acknowledgement"), await count("core.run")], [0, 0]);
  });

  it("acknowledges a customer once the id is typed again, and not when the kind is typed with it", async () => {
    const refused = await run(customer, { terminal: true, typed: "customer cus_example\n" });
    assert.equal(refused.status, 1, refused.out);
    assert.match(refused.out, /Acknowledge as uncovered customer cus_example\. Type its id again to confirm:/);
    assert.match(refused.out, /the id typed does not match\. Nothing was written/);
    assert.deepEqual([await count("acquisition.protection_acknowledgement"), await count("core.run")], [0, 0]);

    const r = await run(customer, { terminal: true, typed: "cus_example\n" });
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /acknowledged: customer cus_example no longer stops runs/);
    const [row] = (await client.query("select a.customer_id, a.account_id, a.note, a.actor_type, a.actor_id, k.process_key, k.trigger from acquisition.protection_acknowledgement a join core.run k on k.id = a.run_id")).rows;
    assert.deepEqual(row, {
      customer_id: "cus_example",
      account_id: null,
      note: "may stay uncovered",
      actor_type: "human",
      actor_id: "an operator",
      process_key: "acquisition.protection.acknowledge",
      trigger: "cli",
    });
  });

  it("acknowledges an account once its id is typed again, and not when the kind is typed with it", async () => {
    const refused = await run(account, { terminal: true, typed: "account acct_example\n" });
    assert.equal(refused.status, 1, refused.out);
    assert.match(refused.out, /Acknowledge as unmatched account acct_example\. Type its id again to confirm:/);
    assert.deepEqual([await count("acquisition.protection_acknowledgement"), await count("core.run")], [0, 0]);

    const r = await run(account, { terminal: true, typed: "acct_example\n" });
    assert.equal(r.status, 0, r.out);
    const [row] = (await client.query("select customer_id, account_id from acquisition.protection_acknowledgement")).rows;
    assert.deepEqual(row, { customer_id: null, account_id: "acct_example" });
  });

  it("the refusal of the kind is the comparison: without it, the same typing writes, and a pipe still does not", async () => {
    const source = readFileSync(command, "utf8");
    assert.equal(source.split(guard).length, 2, "the comparison is the one guard");
    const unguarded = join(import.meta.dirname, `acknowledge-unguarded-${process.pid}.ts`);
    writeFileSync(unguarded, source.replace(guard, "return true;"));
    try {
      const written = await run(customer, { file: unguarded, terminal: true, typed: "customer cus_example\n" });
      assert.equal(written.status, 0, written.out);
      assert.equal(await count("acquisition.protection_acknowledgement"), 1, "removing the comparison accepts the kind typed with the id");

      await client.query("truncate acquisition.protection_acknowledgement, core.run cascade");
      const piped = await run(customer, { file: unguarded, typed: "cus_example\n" });
      assert.equal(piped.status, 1, piped.out);
      assert.match(piped.out, /a person acknowledges, at a terminal\. Nothing was written/);
      assert.equal(await count("acquisition.protection_acknowledgement"), 0, "the terminal is a different guard");
    } finally {
      rmSync(unguarded, { force: true });
    }
  });
});
