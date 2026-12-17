/**
 * Truth entries (0097): the form, the load, and the composition. A correction
 * does not replace the entry it names. Composition cannot invent a said
 * exclusion from a list of operations.
 */

import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";

import type { TruthEntry } from "./types.js";
import { loadTruthEntries } from "./load.js";
import { composeEntries, validateTruthEntry } from "./validate.js";

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const dir = () => {
  const d = mkdtempSync(join(tmpdir(), "truth-entries-"));
  dirs.push(d);
  return d;
};

const finding: TruthEntry = {
  id: "2026-03-15-ops-1",
  form: "finding",
  by: "ops",
  at: "2026-03-15",
  text: "Operations that enrich people and extract places are not part of the public offer. They must not appear in a message.",
};

const correction: TruthEntry = {
  id: "2026-03-16-ops-1",
  form: "correction",
  by: "ops",
  at: "2026-03-16",
  corrects: finding.id,
  text: "The same exclusion stands. The earlier finding named the operations; this one names the consequence for the message.",
};

describe("validateTruthEntry", () => {
  it("accepts a finding and a correction that names another", () => {
    assert.ok(validateTruthEntry(finding).ok);
    assert.ok(validateTruthEntry(correction).ok);
  });

  it("refuses a correction without corrects, and corrects on a non-correction", () => {
    assert.ok(!validateTruthEntry({ ...correction, corrects: undefined }).ok);
    assert.ok(!validateTruthEntry({ ...finding, corrects: "x" }).ok);
  });
});

describe("loadTruthEntries", () => {
  it("loads *.entry.yaml in date order for compose, and keeps a corrected entry", () => {
    const root = dir();
    writeFileSync(
      join(root, "later.entry.yaml"),
      ["id: 2026-03-16-ops-1", "form: correction", "by: ops", 'at: "2026-03-16"', "corrects: 2026-03-15-ops-1", "text: The same exclusion stands."].join("\n") + "\n",
    );
    writeFileSync(
      join(root, "earlier.entry.yaml"),
      ["id: 2026-03-15-ops-1", "form: finding", "by: ops", 'at: "2026-03-15"', "text: Operations that enrich people are not part of the public offer."].join("\n") + "\n",
    );
    writeFileSync(join(root, "icp.yaml"), 'key: x\nkind: icp\nowner: ops\nvalidatedAt: "2026-01-01"\n');
    const loaded = loadTruthEntries(root);
    assert.ok(loaded.ok, JSON.stringify(loaded.issues));
    assert.equal(loaded.entries.length, 2);
    const md = composeEntries(loaded.entries);
    assert.match(md, /### finding — ops, 2026-03-15/);
    assert.match(md, /### correction — ops, 2026-03-16 \(corrects 2026-03-15-ops-1\)/);
    assert.ok(md.indexOf("finding") < md.indexOf("correction"), md);
    assert.match(md, /not part of the public offer/);
    assert.match(md, /The same exclusion stands/);
  });

  it("refuses a duplicate id and a correction of an unknown entry", () => {
    const root = dir();
    writeFileSync(join(root, "a.entry.yaml"), `id: same\nform: finding\nby: ops\nat: "2026-01-01"\ntext: one\n`);
    writeFileSync(join(root, "b.entry.yaml"), `id: same\nform: finding\nby: ops\nat: "2026-01-02"\ntext: two\n`);
    const dup = loadTruthEntries(root);
    assert.ok(!dup.ok);
    assert.ok(dup.issues.some((i) => /already defined/.test(i.message)));

    const alone = dir();
    writeFileSync(join(alone, "c.entry.yaml"), `id: c\nform: correction\nby: ops\nat: "2026-01-01"\ncorrects: missing\ntext: x\n`);
    const missing = loadTruthEntries(alone);
    assert.ok(!missing.ok);
    assert.ok(missing.issues.some((i) => /not among the loaded/.test(i.message)));
  });
});

describe("composeEntries", () => {
  it("does not invent a said exclusion from a list of operations", () => {
    // Contre-témoin shape: a machine half listing operations produces no
    // entry. Composition of an empty set is empty; the exclusion only appears
    // when someone deposited the sentence.
    const operations = ["enrich-people", "extract-places", "enrich-people-deferred"];
    assert.equal(composeEntries([]), "");
    assert.equal(operations.join("\n").includes("public offer"), false);
    const md = composeEntries([finding]);
    assert.match(md, /not part of the public offer/);
    assert.equal(md.includes("enrich-people"), false);
  });
});
