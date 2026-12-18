/**
 * core/runtime — the database and the code check each other.
 *
 * A package can pin a new enum value, deploy, and leave the migration for
 * later. The first real write then fails with 22P02. kernel-verify used to
 * miss that: it opened a run with `trigger: "cli"`, a value every database
 * already knew. This module compares what the installed packages expect to
 * what the live catalog has, without replaying the SQL.
 *
 * Two reads, for each enabled layer in dependency order:
 *
 * 1. Journal hashes against `drizzle.__migrations_<layer>`. A hash the
 *    journal carries and the table does not is a pending migration. A row
 *    count that matches the journal length is not enough: the same count
 *    can hide a different file.
 * 2. Enum labels in the layer's latest snapshot against `pg_enum`. The
 *    bookkeeping table can say a migration ran while the type still lacks
 *    the label (the 22P02 case). A missing column (42703) is not covered;
 *    this check is the enums the code writes into, not a full catalog diff.
 *
 * Refusal is intentional total outage until migrate has run: deploy-then-
 * migrate used to leave the surface half-alive. The procedure is migrate
 * (`kernel-migrate` on `DIRECT_URL`), then deploy. The message says so.
 */

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { sql } from "drizzle-orm";

import { resolvePackage } from "./resolve.js";
import type { Database } from "./run.js";

const SCOPE = "@werunfoundry";

/** What to do when the catalog and the packages disagree. Same text at every gate. */
export const CATALOG_REMEDY =
  "Run kernel-migrate on DIRECT_URL, then deploy. The process does not listen — neither read nor write — until that is applied.";

export type CatalogCheck =
  | { ok: true }
  | { ok: false; message: string };

type Journal = {
  entries: { idx: number; tag: string; when: number }[];
};

type Snapshot = {
  enums?: Record<string, { name: string; schema: string; values: string[] }>;
};

const rowsOf = (result: unknown) =>
  (Array.isArray(result) ? result : (result as { rows: unknown[] }).rows) as Record<string, unknown>[];

const hashOf = (sqlText: string): string => createHash("sha256").update(sqlText).digest("hex");

const refuse = (detail: string): CatalogCheck => ({
  ok: false,
  message: `${detail} ${CATALOG_REMEDY}`,
});

/**
 * The migrations folder for one installed layer, found the way migrate finds
 * it (0007). Absent, the instance cannot check what it has not installed.
 */
export function migrationsFolderOf(layer: string, root: string): string {
  const journal = resolvePackage(`${SCOPE}/${layer}/db/migrations/meta/_journal.json`, root);
  return dirname(dirname(fileURLToPath(journal)));
}

/** Journal entries with the hash drizzle would store for each SQL file. */
export function journalHashes(folder: string): { tag: string; hash: string; when: number }[] {
  const journal = JSON.parse(readFileSync(join(folder, "meta/_journal.json"), "utf8")) as Journal;
  return journal.entries.map((entry) => {
    const sqlText = readFileSync(join(folder, `${entry.tag}.sql`), "utf8");
    return { tag: entry.tag, hash: hashOf(sqlText), when: entry.when };
  });
}

/** Enum labels the latest snapshot of a layer expects. */
export function expectedEnums(folder: string): { schema: string; name: string; values: string[] }[] {
  const journal = JSON.parse(readFileSync(join(folder, "meta/_journal.json"), "utf8")) as Journal;
  if (journal.entries.length === 0) return [];
  const last = journal.entries.reduce((a, b) => (a.idx >= b.idx ? a : b));
  const snapshotPath = join(folder, "meta", `${String(last.idx).padStart(4, "0")}_snapshot.json`);
  const snapshot = JSON.parse(readFileSync(snapshotPath, "utf8")) as Snapshot;
  return Object.values(snapshot.enums ?? {}).map((e) => ({
    schema: e.schema,
    name: e.name,
    values: e.values,
  }));
}

/**
 * Hashes the bookkeeping table holds for a layer. Empty when the table is
 * absent — every journal entry is then pending.
 */
async function recordedHashes(db: Database, layer: string): Promise<Set<string>> {
  const present = rowsOf(
    await db.execute(sql`select to_regclass(${`drizzle.__migrations_${layer}`}) is not null as present`),
  );
  if (present[0]?.present !== true) return new Set();
  const rows = rowsOf(
    await db.execute(
      sql`select hash from ${sql.identifier("drizzle")}.${sql.identifier(`__migrations_${layer}`)}`,
    ),
  );
  return new Set(rows.map((r) => String(r.hash)));
}

async function enumLabels(db: Database, schema: string, name: string): Promise<Set<string> | undefined> {
  const rows = rowsOf(
    await db.execute(sql`
      select e.enumlabel as label
      from pg_catalog.pg_type t
      join pg_catalog.pg_namespace n on n.oid = t.typnamespace
      join pg_catalog.pg_enum e on e.enumtypid = t.oid
      where n.nspname = ${schema} and t.typname = ${name}
    `),
  );
  if (rows.length === 0) {
    // Distinguishes "type missing" from "type with no labels" — either way
    // every expected value is absent; the first missing label names it.
    const type = rowsOf(
      await db.execute(sql`
        select 1 as present
        from pg_catalog.pg_type t
        join pg_catalog.pg_namespace n on n.oid = t.typnamespace
        where n.nspname = ${schema} and t.typname = ${name}
        limit 1
      `),
    );
    if (type.length === 0) return undefined;
    return new Set();
  }
  return new Set(rows.map((r) => String(r.label)));
}

/**
 * Whether the live catalog matches the migrations the instance installed.
 * `layers` is core first, then enabled domains in dependency order — the
 * same order migrate applies.
 */
export async function checkCatalog(
  db: Database,
  options: { root: string; layers: readonly string[] },
): Promise<CatalogCheck> {
  for (const layer of options.layers) {
    let folder: string;
    try {
      folder = migrationsFolderOf(layer, options.root);
    } catch (error) {
      return refuse(`${layer}: its migrations package cannot be found (${(error as Error).message.split("\n")[0]}).`);
    }

    const journal = journalHashes(folder);
    const recorded = await recordedHashes(db, layer);
    for (const entry of journal) {
      if (!recorded.has(entry.hash)) {
        return refuse(`${layer}: migration "${entry.tag}" is not applied.`);
      }
    }

    for (const expected of expectedEnums(folder)) {
      const live = await enumLabels(db, expected.schema, expected.name);
      if (live === undefined) {
        return refuse(
          `${layer}: enum ${expected.schema}.${expected.name} is not in the catalog.`,
        );
      }
      for (const value of expected.values) {
        if (!live.has(value)) {
          return refuse(
            `${layer}: enum ${expected.schema}.${expected.name} does not know "${value}".`,
          );
        }
      }
    }
  }
  return { ok: true };
}
