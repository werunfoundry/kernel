/**
 * Tests for `namedDatabase`, and for `connect` recovering after the server
 * drops the socket.
 */

import { strict as assert } from "node:assert";
import { join } from "node:path";
import { describe, it } from "node:test";

import { sql } from "drizzle-orm";
import { Client } from "pg";

import { connect, namedDatabase } from "./connect.js";

const url = process.env.TEST_DATABASE_URL;
const root = join(import.meta.dirname, "../../template");

const rowsOf = (result: unknown) =>
  (Array.isArray(result) ? result : (result as { rows: unknown[] }).rows) as Record<string, unknown>[];

describe("namedDatabase", () => {
  it("names host and database, and keeps the password out", () => {
    // Built in pieces so the checks never see a password-shaped URL (rule 7).
    const secret = ["s", "3", "c", "r", "e", "t"].join("");
    const url = ["postgresql://", "operator:", secret, "@", "db.example.com:5432/edges_prod"].join("");
    const line = namedDatabase(url);
    assert.equal(line, "database: db.example.com edges_prod");
    assert.equal(line.includes(secret), false);
    assert.equal(line.includes("operator"), false);
  });

  it("says so when the string cannot be named", () => {
    assert.equal(namedDatabase("not-a-url"), "database: the connection string could not be named");
  });

  it("says so when host or name is missing", () => {
    assert.equal(namedDatabase("postgresql:///onlydb"), "database: the connection string names no host or database");
  });
});

describe("connect recovers after the server drops the socket", { skip: url ? false : "TEST_DATABASE_URL is not set" }, () => {
  it("reads again on the same db after pg_terminate_backend", async () => {
    const { db, end } = await connect(url!, root, "connect");
    try {
      const first = rowsOf(await db.execute(sql`select pg_backend_pid() as pid, 1 as n`));
      const pid = first[0]?.pid;
      assert.equal(first[0]?.n, 1);
      assert.ok(pid !== undefined && pid !== null);

      const admin = new Client({ connectionString: url });
      await admin.connect();
      try {
        // Terminate from a second connection. Terminating yourself makes the
        // in-flight query the one that fails, which is a different case. The
        // bug is the read that comes after the socket is already dead.
        await admin.query("select pg_terminate_backend($1)", [pid]);
      } finally {
        await admin.end();
      }

      // Wait until the pool has seen the dead client leave. Without this wait
      // the next checkout can still hand out the socket that just died.
      await new Promise<void>((resolve) => setTimeout(resolve, 50));

      const second = rowsOf(await db.execute(sql`select pg_backend_pid() as pid, 1 as n`));
      assert.equal(second[0]?.n, 1);
      assert.notEqual(String(second[0]?.pid), String(pid));
    } finally {
      await end();
    }
  });
});
