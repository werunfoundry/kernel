/**
 * Truth entries (0097): the form, the load, and the composition. A correction
 * does not replace the entry it names. Composition cannot invent a said
 * exclusion from a list of operations.
 */

import { strict as assert } from "node:assert";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, it } from "node:test";

import type { TruthEntry } from "./types.js";
import { loadTruthEntries, loadTruths } from "./load.js";
import { composeEntries, validateTruthEntry } from "./validate.js";

const here = dirname(fileURLToPath(import.meta.url));
const loadSource = join(here, "load.ts");
const unguarded = join(here, `load-unguarded-${process.pid}.ts`);

const dirs: string[] = [];
afterEach(() => {
  rmSync(unguarded, { force: true });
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
    // loadTruths leaves *.entry.yaml alone: a claim and an entry share the directory.
    const claims = loadTruths(root, { knownKinds: ["icp"] });
    assert.ok(claims.ok, JSON.stringify(claims.issues));
    assert.equal(claims.truths.length, 1);
    assert.equal(claims.truths[0]?.key, "x");
    assert.ok(!claims.issues.some((i) => /\.entry\.ya?ml/i.test(i.at)));
    const md = composeEntries(loaded.entries);
    assert.match(md, /### finding — ops, 2026-03-15/);
    assert.match(md, /### correction — ops, 2026-03-16 \(corrects 2026-03-15-ops-1\)/);
    assert.ok(md.indexOf("finding") < md.indexOf("correction"), md);
    assert.match(md, /not part of the public offer/);
    assert.match(md, /The same exclusion stands/);
  });

  it("without the skip, the same entry file is refused as a claim", async () => {
    // Counter-witness: remove only the `.entry.yaml` continue. The file
    // matches *.yaml, validateTruth looks for a key, and the claim load fails.
    const root = dir();
    writeFileSync(
      join(root, "said.entry.yaml"),
      ["id: said-1", "form: finding", "by: ops", 'at: "2026-03-15"', "text: A said sentence."].join("\n") + "\n",
    );
    const withSkip = loadTruths(root);
    assert.ok(withSkip.ok, JSON.stringify(withSkip.issues));
    assert.equal(withSkip.truths.length, 0);

    const source = readFileSync(loadSource, "utf8");
    const skip = 'if (/\\.entry\\.ya?ml$/i.test(entry)) continue;\n';
    assert.equal(source.split(skip).length, 2, "the entry skip is the one guard");
    writeFileSync(unguarded, source.replace(skip, ""));
    const mod = (await import(pathToFileURL(unguarded).href + `?t=${Date.now()}`)) as {
      loadTruths: typeof loadTruths;
    };
    const without = mod.loadTruths(root);
    assert.ok(!without.ok);
    // The refusal is a claim's: missing key, not an entry's form. The path
    // is the entry file; the field is key.
    assert.ok(without.issues.some((i) => /said\.entry\.ya?ml:key$/i.test(i.at)), JSON.stringify(without.issues));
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
