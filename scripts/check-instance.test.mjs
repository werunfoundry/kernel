/**
 * Tests for the check an instance runs on itself — the rule of decision 0025
 * only: the engine is consumed as a published version or a packed tarball,
 * never a folder. Each test writes one instance with one dependency spec and
 * asserts what the check says about it.
 *
 *   node --test "scripts/**\/*.test.mjs"
 */

import { strict as assert } from "node:assert";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, describe, it } from "node:test";

const CHECK = join(dirname(fileURLToPath(import.meta.url)), "../core/scripts/check-instance.mjs");
const made = [];

function instance(files) {
  const dir = mkdtempSync(join(tmpdir(), "instance-"));
  made.push(dir);
  for (const [path, body] of Object.entries(files)) {
    const full = join(dir, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  }
  execFileSync("git", ["init", "-q"], { cwd: dir });
  return dir;
}

const pkg = (fields) => JSON.stringify({ name: "x", private: true, ...fields }, null, 2);

function run(dir) {
  const r = spawnSync(process.execPath, [CHECK], { cwd: dir, encoding: "utf8" });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

const refuses = (dir, needle) => {
  const { code, out } = run(dir);
  assert.equal(code, 1, `expected a refusal:\n${out}`);
  assert.match(out, /decision 0025/, out);
  assert.match(out, new RegExp(needle), out);
};
const accepts = (dir) => {
  const { code, out } = run(dir);
  assert.equal(code, 0, `expected acceptance:\n${out}`);
};

after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

describe("decision 0025 — the engine is consumed as published, never as a folder", () => {
  it("accepts a version and a packed tarball", () => {
    accepts(instance({ "package.json": pkg({ dependencies: { "@werunfoundry/core": "^0.1.0", "@werunfoundry/acquisition": "file:../packs/werunfoundry-acquisition-0.1.0.tgz" } }) }));
  });

  it("refuses a folder by file:", () => {
    refuses(instance({ "package.json": pkg({ dependencies: { "@werunfoundry/core": "file:../kernel/core" } }) }), "file:\\.\\./kernel/core");
  });

  it("refuses link:, portal: and workspace:", () => {
    for (const spec of ["link:../kernel/core", "portal:../kernel/core", "workspace:*"]) {
      refuses(instance({ "package.json": pkg({ devDependencies: { "@werunfoundry/core": spec } }) }), spec.replace("*", "\\*"));
    }
  });

  it("refuses a folder in the overrides, where it replaces a version without saying so", () => {
    refuses(instance({ "package.json": pkg({ pnpm: { overrides: { "@werunfoundry/acquisition": "file:../kernel/domains/acquisition" } } }) }), "acquisition");
    refuses(instance({ "package.json": pkg({}), "pnpm-workspace.yaml": 'overrides:\n  "@werunfoundry/relations": "file:../kernel/domains/relations"\n' }), "relations");
  });

  it("leaves other packages' specs alone: the rule is about the engine", () => {
    accepts(instance({ "package.json": pkg({ dependencies: { "some-local-tool": "file:../tool" } }) }));
  });
});

describe("the composition root's wiring (decision 0084)", () => {
  const kernel = join(dirname(fileURLToPath(import.meta.url)), "..");
  const PASS = `import { compose as composeRoot } from "@werunfoundry/core/runtime/compose";
export const importModule = (specifier) => import(specifier);
export function compose(options) {
  return composeRoot({ root: options.root, env: options.env, manifest: options.manifest, importModule });
}
`;

  function without(marker) {
    const source = readFileSync(CHECK, "utf8");
    const start = `/* guard:${marker} */`;
    const end = `/* /guard:${marker} */`;
    const from = source.indexOf(start);
    const to = source.indexOf(end);
    assert.ok(from !== -1 && to > from, `guard ${marker} is marked in the check`);
    const stripped = source.slice(0, from) + source.slice(to + end.length);
    const dir = mkdtempSync(join(tmpdir(), "check-stripped-"));
    made.push(dir);
    const file = join(dir, "check.mjs");
    writeFileSync(file, stripped);
    return file;
  }
  function acceptsWithout(marker, dir) {
    const r = spawnSync(process.execPath, [without(marker)], { cwd: dir, encoding: "utf8" });
    assert.equal(r.status, 0, `expected the fixture to pass once the guard is gone:\n${r.stdout}${r.stderr}`);
  }
  const refusesWiring = (dir, needle) => {
    const { code, out } = run(dir);
    assert.equal(code, 1, `expected a refusal:\n${out}`);
    assert.match(out, new RegExp(needle), out);
  };

  it("accepts the wiring the engine ships, and a comment that names a forbidden import", () => {
    accepts(instance({ "scripts/compose.ts": readFileSync(join(kernel, "template/scripts/compose.ts"), "utf8") }));
    accepts(instance({ "scripts/compose.ts": `// import { enrol } from "@werunfoundry/acquisition/runtime/enrol";\n${PASS}` }));
  });

  it("refuses code outside adapters/ and scripts/, and the same file passes once that guard is gone", () => {
    const dir = instance({ "lib/compose.ts": "export const x = 1;\n" });
    refusesWiring(dir, "lib/compose\\.ts\\n.*an instance holds adapters, not code");
    acceptsWithout("code-lives-in-adapters-or-scripts", dir);
  });

  it("refuses a domain runtime and a schema, and each passes once that guard is gone", () => {
    const runtime = instance({ "scripts/compose.ts": `import { enrol } from "@werunfoundry/acquisition/runtime/enrol";\n${PASS}` });
    refusesWiring(runtime, "imports @werunfoundry/acquisition/runtime/enrol");
    acceptsWithout("wiring-passes-the-importer", runtime);
    const schema = instance({ "scripts/compose.ts": `import { t } from "@werunfoundry/acquisition/db/schema";\n${PASS}` });
    refusesWiring(schema, "imports @werunfoundry/acquisition/db/schema");
    acceptsWithout("wiring-passes-the-importer", schema);
  });

  it("refuses the wiring passing importModule any number of times but once", () => {
    const none = instance({ "scripts/compose.ts": 'import { compose as composeRoot } from "@werunfoundry/core/runtime/compose";\nexport const unused = composeRoot;\n' });
    refusesWiring(none, "passes importModule 0 times");
    acceptsWithout("wiring-passes-the-importer", none);
    const twice = instance({
      "scripts/compose.ts": `${PASS}export const again = (options) => composeRoot({ root: options.root, env: options.env, manifest: options.manifest, importModule });\n`,
    });
    refusesWiring(twice, "passes importModule 2 times");
    acceptsWithout("wiring-passes-the-importer", twice);
  });

  it("accepts a hosted entry that imports only the wiring, the caller surface, or a node: module", () => {
    accepts(instance({
      "scripts/compose.ts": PASS,
      "api/stop-protected.ts": [
        'import { compose } from "../scripts/compose.ts";',
        'import { spawn } from "node:child_process";',
        'import { boot } from "@werunfoundry/core/runtime/boot";',
        'import { connect } from "@werunfoundry/core/runtime/connect";',
        'import { createApi } from "@werunfoundry/api";',
        'import { createMcp } from "@werunfoundry/api/mcp";',
        '// import { schema } from "@werunfoundry/acquisition";',
        "export const entry = compose ?? spawn ?? boot ?? connect ?? createApi ?? createMcp;",
        "",
      ].join("\n"),
    }));
  });

  it("refuses a hosted entry that imports a domain runtime, a schema, or a domain package, and each passes once that guard is gone", () => {
    const runtime = instance({
      "api/stop-protected.ts": 'import { stopProtectedRun } from "@werunfoundry/acquisition/runtime/protected";\nexport const entry = stopProtectedRun;\n',
    });
    refusesWiring(runtime, "imports @werunfoundry/acquisition/runtime/protected");
    acceptsWithout("hosted-entry-does-not-decide", runtime);
    const schema = instance({
      "api/stop-protected.ts": 'import { t } from "@werunfoundry/acquisition/db/schema";\nexport const entry = t;\n',
    });
    refusesWiring(schema, "imports @werunfoundry/acquisition/db/schema");
    acceptsWithout("hosted-entry-does-not-decide", schema);
    const bare = instance({
      "api/stop-protected.ts": 'import * as acquisition from "@werunfoundry/acquisition";\nexport const entry = acquisition;\n',
    });
    refusesWiring(bare, "imports @werunfoundry/acquisition");
    acceptsWithout("hosted-entry-does-not-decide", bare);
    const relations = instance({
      "api/stop-protected.ts": 'import * as relations from "@werunfoundry/relations";\nexport const entry = relations;\n',
    });
    refusesWiring(relations, "imports @werunfoundry/relations");
    acceptsWithout("hosted-entry-does-not-decide", relations);
    const core = instance({
      "api/stop-protected.ts": 'import * as core from "@werunfoundry/core";\nexport const entry = core;\n',
    });
    refusesWiring(core, "imports @werunfoundry/core");
    acceptsWithout("hosted-entry-does-not-decide", core);
    const elsewhere = instance({
      "api/stop-protected.ts": 'import { x } from "../adapters/sandbox.ts";\nexport const entry = x;\n',
    });
    refusesWiring(elsewhere, "imports \\.\\./adapters/sandbox\\.ts");
    acceptsWithout("hosted-entry-does-not-decide", elsewhere);
    const declared = instance({
      "api/stop-protected.ts": 'import { pgSchema } from "drizzle-orm/pg-core";\nexport const s = pgSchema("api");\n',
    });
    refusesWiring(declared, "declares a schema");
    acceptsWithout("hosted-entry-does-not-decide", declared);
  });

  it("refuses the instance passing importModule to boot, and the same file passes once that guard is gone", () => {
    const dir = instance({
      "scripts/compose.ts": `import { compose as composeRoot } from "@werunfoundry/core/runtime/compose";
export const importModule = (specifier) => import(specifier);
export function compose(options) {
  return boot({ root: options.root, env: options.env, manifest: options.manifest, importModule });
}
`,
    });
    refusesWiring(dir, "passes importModule to boot");
    acceptsWithout("instance-does-not-pass-importModule-to-boot", dir);
  });
});
