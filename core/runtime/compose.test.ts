/**
 * Tests for the composition root.
 *
 * The importer is the instance's. A test that only injects one would pass
 * while this file never handed it on, which is the failure the resolver's
 * first tests hid. One case below records the specifier and then imports it
 * for real. Another runs the wiring the engine ships, from a copy that lives
 * in the instance, so a bare specifier resolves from there.
 */

import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, describe, it } from "node:test";

import { type BootResult } from "./boot.js";
import { compose } from "./compose.js";
import { checkValueOf, generateSecret } from "./fingerprint.js";

const kernel = join(import.meta.dirname, "../..");
const made: string[] = [];

after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

function instance(files: Record<string, string>, domains: string[] = ["relations"]): string {
  const root = mkdtempSync(join(tmpdir(), "compose-"));
  made.push(root);
  for (const name of domains) {
    const link = join(root, "node_modules/@werunfoundry", name);
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(join(kernel, "domains", name), link, "dir");
  }
  for (const [path, body] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  }
  return root;
}

const SECRET = generateSecret();
const ENV = { KERNEL_FINGERPRINT_T1: SECRET };
const register = [
  "fingerprints:",
  "  writes: T1",
  "  versions:",
  `    - { label: T1, check: ${checkValueOf(SECRET)}, reason: "a test" }`,
];
const manifest = (adapter: string) =>
  ["instance: test", "truthsDir: truths", "enabledDomains: [relations]", "providers:", `  - { contract: crm, adapter: ${adapter}, env: [] }`, ...register, ""].join("\n");

const ADAPTER = "export default () => ({ provider: 'from-disk' });\n";

describe("the composition root", () => {
  it("refuses to import on its own, which the default importer would report as a missing file", async () => {
    const root = instance({ "manifest.yaml": manifest("./adapters/absent.mjs") });
    const r = await compose({ root, env: ENV } as unknown as Parameters<typeof compose>[0]);
    assert.equal(r.ok, false);
    const messages = r.issues.map((i) => i.message).join("\n");
    assert.match(messages, /does not import on its own/);
    assert.doesNotMatch(messages, /cannot be loaded/);
  });

  it("hands the importer to boot, and that importer loads the adapter", async () => {
    const root = instance({
      "manifest.yaml": manifest("./adapters/crm.mjs"),
      "adapters/crm.mjs": ADAPTER,
    });
    const seen: string[] = [];
    const r = await compose({
      root,
      env: ENV,
      importModule: async (specifier) => {
        seen.push(specifier);
        return import(specifier);
      },
    });
    assert.equal(r.ok, true, JSON.stringify(r.issues));
    assert.ok(seen.some((specifier) => specifier.includes("crm.mjs")), JSON.stringify(seen));
    if (!r.ok) return;
    assert.equal(r.registry.list()[0]?.provider, "from-disk");
  });

  it("loads a relative adapter through the wiring the engine ships", async () => {
    const root = instance({
      "manifest.yaml": manifest("./adapters/crm.mjs"),
      "adapters/crm.mjs": ADAPTER,
    });
    const shipped = (await import(pathToFileURL(join(kernel, "template/scripts/compose.ts")).href)) as {
      compose: (options: { root: string; env: Record<string, string | undefined> }) => Promise<BootResult>;
    };
    const r = await shipped.compose({ root, env: ENV });
    assert.equal(r.ok, true, JSON.stringify(r.issues));
    if (!r.ok) return;
    assert.equal(r.registry.list()[0]?.provider, "from-disk");
  });

  it("loads a bare specifier from the instance the wiring lives in", async () => {
    const root = instance({
      "package.json": '{ "name": "instance", "private": true, "type": "module" }\n',
      "manifest.yaml": manifest('"@fixture/crm"'),
      "scripts/compose.ts": readFileSync(join(kernel, "template/scripts/compose.ts"), "utf8"),
      "node_modules/@fixture/crm/package.json": '{ "name": "@fixture/crm", "type": "module", "exports": "./index.js" }\n',
      "node_modules/@fixture/crm/index.js": "export default () => ({ provider: 'from-the-instance' });\n",
    });
    symlinkSync(join(kernel, "core"), join(root, "node_modules/@werunfoundry/core"), "dir");
    const shipped = (await import(pathToFileURL(join(root, "scripts/compose.ts")).href)) as {
      compose: (options: { root: string; env: Record<string, string | undefined> }) => Promise<BootResult>;
    };
    const r = await shipped.compose({ root, env: ENV });
    assert.equal(r.ok, true, JSON.stringify(r.issues));
    if (!r.ok) return;
    assert.equal(r.registry.list()[0]?.provider, "from-the-instance");
  });
});
