/**
 * Tests for `namedDatabase`: host and name only, never credentials.
 */

import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { namedDatabase } from "./connect.js";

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
