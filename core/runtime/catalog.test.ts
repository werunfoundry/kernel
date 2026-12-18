/**
 * Tests for the catalog guard: journal hashes and enum labels, against a
 * real database. The counter-witness is a compare that only asks whether
 * `cli` is present — that is what left yesterday's deploy green.
 */

import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, symlinkSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";

import { drizzle } from "drizzle-orm/node-postgres";
import { Client } from "pg";

import {
  CATALOG_REMEDY,
  checkCatalog,
  expectedEnums,
  journalHashes,
  migrationsFolderOf,
} from "./catalog.js";
import type { Database } from "./run.js";

const base = process.env.TEST_DATABASE_URL;
const kernel = join(import.meta.dirname, "../..");
const database = `kernel_catalog_${process.pid}`;
let admin: Client;
let url = "";
const made: string[] = [];

before(async () => {
  if (!base) return;
  admin = new Client({ connectionString: base });
  await admin.connect();
  await admin.query(`create database ${database}`);
  const u = new URL(base);
  u.pathname = `/${database}`;
  url = u.toString();
});

after(async () => {
  if (admin) {
    await admin.query(`drop database if exists ${database} with (force)`);
    await admin.end();
  }
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const hashOf = (sqlText: string) => createHash("sha256").update(sqlText).digest("hex");

const coreFolder = join(kernel, "core/db/migrations");

async function withDb<T>(fn: (client: Client, db: Database) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(client, drizzle(client) as unknown as Database);
  } finally {
    await client.end();
  }
}

async function reset() {
  await withDb(async (client) => {
    await client.query("drop schema if exists core cascade");
    await client.query("drop schema if exists drizzle cascade");
  });
}

/** Apply core SQL files whose tag sorts at or before `through` (inclusive). */
async function applyCoreThrough(through: string, client: Client) {
  const files = readdirSync(coreFolder)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of files) {
    const tag = file.replace(/\.sql$/, "");
    if (tag > through) break;
    await client.query(readFileSync(join(coreFolder, file), "utf8"));
  }
}

async function recordHashes(client: Client, through: string) {
  await client.query("create schema if not exists drizzle");
  await client.query(
    "create table if not exists drizzle.__migrations_core (id serial primary key, hash text not null, created_at bigint)",
  );
  await client.query("truncate drizzle.__migrations_core");
  for (const entry of journalHashes(coreFolder)) {
    if (entry.tag > through) break;
    await client.query("insert into drizzle.__migrations_core (hash, created_at) values ($1, $2)", [
      entry.hash,
      entry.when,
    ]);
  }
}

/** An instance root that resolves the core package the way migrate does. */
function instanceRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "catalog-"));
  made.push(root);
  const at = join(root, "node_modules/@werunfoundry/core");
  mkdirSync(dirname(at), { recursive: true });
  symlinkSync(join(kernel, "core"), at, "dir");
  writeFileSync(join(root, "manifest.yaml"), "instance: catalog-test\nenabledDomains: []\nproviders: []\n");
  return root;
}

describe("catalog guard", { skip: base ? false : "TEST_DATABASE_URL is not set" }, () => {
  it("accepts a catalog that has every core migration and every enum label", async () => {
    await reset();
    const root = instanceRoot();
    await withDb(async (client, db) => {
      // Through the latest core tag — a new migration must update this string.
      await applyCoreThrough("0007_run_abandoned", client);
      await recordHashes(client, "0007_run_abandoned");
      const result = await checkCatalog(db, { root, layers: ["core"] });
      assert.equal(result.ok, true, result.ok ? "" : result.message);
    });
  });

  it("refuses when a journal hash is missing, names the tag, and says to migrate then deploy", async () => {
    await reset();
    const root = instanceRoot();
    await withDb(async (client, db) => {
      await applyCoreThrough("0004_common_gladiator", client);
      await recordHashes(client, "0004_common_gladiator");
      const result = await checkCatalog(db, { root, layers: ["core"] });
      assert.equal(result.ok, false);
      if (result.ok) return;
      assert.match(result.message, /migration "0005_surface_trigger" is not applied/);
      assert.match(result.message, new RegExp(CATALOG_REMEDY.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    });
  });

  it("refuses when the bookkeeping claims 0007 ran but the enum has no abandoned", async () => {
    await reset();
    const root = instanceRoot();
    await withDb(async (client, db) => {
      // SQL only through 0006: run_status has no `abandoned`. Bookkeeping lies
      // that every later hash is present — the row-count / hash trap — so the
      // enum check is what fires, not a pending 0007. The value is not usable
      // in the transaction that adds it (0101): migrate, then deploy.
      await applyCoreThrough("0006_melodic_mach_iv", client);
      await recordHashes(client, "0006_melodic_mach_iv");
      for (const entry of journalHashes(coreFolder)) {
        if (entry.tag <= "0006_melodic_mach_iv") continue;
        await client.query("insert into drizzle.__migrations_core (hash, created_at) values ($1, $2)", [
          entry.hash,
          entry.when,
        ]);
      }

      const result = await checkCatalog(db, { root, layers: ["core"] });
      assert.equal(result.ok, false);
      if (result.ok) return;
      assert.match(result.message, /enum core\.run_status does not know "abandoned"/);
      assert.match(result.message, /kernel-migrate on DIRECT_URL, then deploy/);
    });
  });

  it("counter-witness: a compare that only looks for cli passes without surface; the guard does not", async () => {
    await reset();
    const root = instanceRoot();
    await withDb(async (client, db) => {
      await applyCoreThrough("0004_common_gladiator", client);
      await recordHashes(client, "0004_common_gladiator");
      const { rows } = await client.query<{ label: string }>(
        `select e.enumlabel as label
         from pg_catalog.pg_type t
         join pg_catalog.pg_namespace n on n.oid = t.typnamespace
         join pg_catalog.pg_enum e on e.enumtypid = t.oid
         where n.nspname = 'core' and t.typname = 'trigger_kind'`,
      );
      const labels = rows.map((r) => r.label);
      assert.ok(labels.includes("cli"));
      assert.equal(labels.includes("surface"), false);
      // The compare verify used to make: open a run with trigger cli. That
      // asks only whether cli is known. It would have passed here.
      assert.ok(labels.includes("cli"), "cli-only would have let this catalog through");

      const result = await checkCatalog(db, { root, layers: ["core"] });
      assert.equal(result.ok, false);
      if (result.ok) return;
      assert.match(result.message, /0005_surface_trigger|does not know "surface"/);
    });
  });

  it("reads the same hashes drizzle stores", () => {
    const folder = migrationsFolderOf("core", (() => {
      const root = instanceRoot();
      return root;
    })());
    const entry = journalHashes(folder).find((e) => e.tag === "0005_surface_trigger");
    assert.ok(entry);
    const sqlText = readFileSync(join(coreFolder, "0005_surface_trigger.sql"), "utf8");
    assert.equal(entry.hash, hashOf(sqlText));
    const enums = expectedEnums(folder);
    const trigger = enums.find((e) => e.schema === "core" && e.name === "trigger_kind");
    assert.ok(trigger?.values.includes("surface"));
  });
});
