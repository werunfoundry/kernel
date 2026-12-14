#!/usr/bin/env node
/**
 * The check an instance runs on itself.
 *
 * It ships from the engine rather than being copied into each instance, so
 * that a rule learned the hard way in one of them reaches the others through
 * a version bump instead of a paste nobody repeats.
 *
 * It guards the *shape* of an instance repository. What is inside the manifest
 * — whether a domain's dependency is enabled, whether a contract is bound
 * twice — is validated by the engine at startup, where the manifest is parsed
 * anyway. This runs before anything is installed and needs no dependencies.
 *
 *   npx kernel-check-instance
 */

import { execSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { posix } from "node:path";

const failures = [];
const fail = (file, line, msg) => failures.push({ file, line, msg });

let files;
try {
  files = execSync("git ls-files --cached --others --exclude-standard", {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
} catch (error) {
  const detail = String(error?.stderr ?? error?.message ?? error).trim().split("\n")[0];
  console.error(`instance: cannot list the files to check — ${detail}`);
  process.exit(2);
}

const tracked = files
  .split("\n")
  .map((f) => f.trim())
  .filter(Boolean)
  .filter((f) => {
    try {
      return statSync(f).isFile();
    } catch {
      return false;
    }
  });

/* -- Doctrine 7: no secret, ever ---------------------------------------- */

const SECRETS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "private key"],
  [/\bsk-[A-Za-z0-9_-]{20,}/, "API key (sk-)"],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}/, "GitHub token"],
  [/\bAKIA[0-9A-Z]{16}\b/, "AWS access key id"],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}/, "Slack token"],
  [/postgres(?:ql)?:\/\/[^\s:@/]+:[^\s@]{6,}@/, "connection string with password"],
];

/* -- Doctrine 8: an instance holds adapters, and nothing else that is code */

const CODE = /\.(ts|tsx|js|mjs|cjs)$/;
const IN_ADAPTERS = /^adapters\//;
/** Entry points an instance is allowed to have, beyond its adapters. */
const ALLOWED_CODE = /^(adapters\/|scripts\/|api\/|drizzle\.config\.ts$)/;
/** A hosted entry (decision 0084). The host loads it; it is not an adapter. */
const HOSTED_ENTRY = /^api\/.*\.(?:ts|tsx|js|mjs|cjs)$/;

/** An adapter that reaches into the database is a domain in the wrong repo. */
const TOUCHES_DB = [
  [/@werunfoundry\/[a-z]+\/db\/schema/, "imports a schema; the engine owns what is persisted"],
  [/\bpgSchema\s*\(/, "declares a schema; an instance never adds tables"],
  [/\bprocess\.env\b/, "reads the environment directly; it receives the variables its binding declared"],
];

const TEXT = /\.(ts|tsx|js|mjs|cjs|json|ya?ml|sql|md|txt|env|sh)$/i;

for (const file of tracked) {
  if (/^\.env($|\.)/.test(file) && file !== ".env.example") {
    fail(file, 0, "an .env file must never be committed");
    continue;
  }

  /* guard:code-lives-in-adapters-or-scripts */
  if (CODE.test(file) && !ALLOWED_CODE.test(file)) {
    fail(file, 0, "an instance holds adapters, not code — this belongs in adapters/, or in the engine");
  }
  /* /guard:code-lives-in-adapters-or-scripts */

  if (!TEXT.test(file)) continue;

  let body;
  try {
    body = readFileSync(file, "utf8");
  } catch {
    continue;
  }
  if (body.includes("\u0000")) continue;

  if (file.endsWith(".json")) {
    try {
      JSON.parse(body);
    } catch (error) {
      fail(file, 0, `is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  body.split("\n").forEach((text, i) => {
    const n = i + 1;
    for (const [re, what] of SECRETS) {
      if (re.test(text)) fail(file, n, `looks like a ${what}`);
    }
    if (IN_ADAPTERS.test(file) && CODE.test(file)) {
      for (const [re, why] of TOUCHES_DB) {
        if (re.test(text) && !/^\s*(\*|\/\/|#)/.test(text)) fail(file, n, why);
      }
    }
  });
}

/* guard:wiring-passes-the-importer */
/**
 * `scripts/compose.ts` is the instance's wiring (decision 0084). It passes
 * the importer to the composition root, once, and it imports that root
 * rather than a domain's runtime or a schema. The hosted entry is not this
 * file, and this check does not admit one.
 *
 * A call whose object closes before `importModule`, or an import whose
 * specifier is not a literal, is not seen: a tripwire on text.
 */
const WIRING = "scripts/compose.ts";
const WIRING_IMPORT = "@werunfoundry/core/runtime/compose";
const WIRING_SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)(["'])([^"']+)\1/gm;
const WIRING_PASSES = /\b[A-Za-z_$][\w$]*\s*\(\s*\{[^}]*\bimportModule\b/g;

function wiringProse(body, index) {
  const line = body.slice(0, index).split("\n").pop() ?? "";
  return /^\s*(\*|\/\/|#)/.test(line);
}
function wiringLine(body, index) {
  return body.slice(0, index).split("\n").length;
}

if (tracked.includes(WIRING)) {
  let body = "";
  try {
    body = readFileSync(WIRING, "utf8");
  } catch {
    body = "";
  }
  for (const match of body.matchAll(WIRING_SPECIFIER)) {
    if (wiringProse(body, match.index)) continue;
    const specifier = match[2];
    if (specifier.startsWith("@werunfoundry/") && specifier !== WIRING_IMPORT) {
      fail(WIRING, wiringLine(body, match.index), `imports ${specifier}: the wiring imports the composition root, not a domain's runtime or a schema (decision 0084)`);
    }
  }
  const passes = [];
  for (const match of body.matchAll(WIRING_PASSES)) {
    if (wiringProse(body, match.index)) continue;
    passes.push(wiringLine(body, match.index));
  }
  if (passes.length !== 1) {
    fail(WIRING, passes[1] ?? passes[0] ?? 0, `passes importModule ${passes.length} times: once, to the composition root (decision 0084)`);
  }
}
/* /guard:wiring-passes-the-importer */

/* guard:instance-does-not-pass-importModule-to-boot */
/**
 * Passing the importer to `boot` is the engine's composition root. The
 * instance passes it to that root. A call through another name is not seen.
 */
const BOOT_WITH_IMPORTER = /boot\s*\(\s*\{[^}]*\bimportModule\b/g;
for (const file of tracked) {
  if (!CODE.test(file)) continue;
  let body;
  try {
    body = readFileSync(file, "utf8");
  } catch {
    continue;
  }
  for (const match of body.matchAll(BOOT_WITH_IMPORTER)) {
    const line = body.slice(0, match.index).split("\n").pop() ?? "";
    if (/^\s*(\*|\/\/|#)/.test(line)) continue;
    fail(file, body.slice(0, match.index).split("\n").length, "passes importModule to boot: the instance passes it to the composition root, which is the one place that passes it on (decision 0084)");
  }
}
/* /guard:instance-does-not-pass-importModule-to-boot */

/* guard:hosted-entry-does-not-decide */
/**
 * The file the host loads composes and routes (decision 0084, *The entry
 * composes and routes*): "It may import the wiring module under `scripts/`,
 * and the surface the engine packages export for a caller." *What it calls
 * is `@werunfoundry/api`*: "It mounts `createApi`, that package's published
 * export, after `boot` and `connect` from `@werunfoundry/core`. The package
 * is what reaches a domain's `runtime/`. The entry does not, and it does
 * not invent a second way to." *`api/` does not become a second place for
 * an adapter or a schema.*
 *
 * Permitted, and nothing else: the wiring, a relative specifier that stays
 * under `scripts/`; that caller surface — `@werunfoundry/api`,
 * `@werunfoundry/api/mcp`, `@werunfoundry/api/openapi.json`, and `boot`,
 * `connect` and `compose` from `@werunfoundry/core`; a `node:` module.
 * Anything else is refused. `@werunfoundry/api/mcp` is 0090's machine form.
 * A domain package's own entry is not the caller surface:
 * `@werunfoundry/relations` and `@werunfoundry/acquisition` re-export
 * `db/schema` from their `index.ts`, so the bare import brings a schema in.
 * A specifier that is not a literal is not seen.
 */
const ENTRY_SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)(["'])([^"']+)\1/gm;
const ENTRY_SURFACE = new Set([
  "@werunfoundry/api",
  "@werunfoundry/api/mcp",
  "@werunfoundry/api/openapi.json",
  "@werunfoundry/core/runtime/boot",
  "@werunfoundry/core/runtime/connect",
  "@werunfoundry/core/runtime/compose",
]);

function entryProse(body, index) {
  const line = body.slice(0, index).split("\n").pop() ?? "";
  return /^\s*(\*|\/\/|#)/.test(line);
}
/** A relative specifier that stays under `scripts/`, the wiring and nothing beside it. */
function entryWiring(file, specifier) {
  if (!specifier.startsWith(".")) return false;
  const resolved = posix.normalize(posix.join(posix.dirname(file), specifier));
  return resolved === "scripts" || resolved.startsWith("scripts/");
}
function entryMayImport(file, specifier) {
  return specifier === "node:" || specifier.startsWith("node:") || ENTRY_SURFACE.has(specifier) || entryWiring(file, specifier);
}

for (const file of tracked) {
  if (!HOSTED_ENTRY.test(file)) continue;
  let body = "";
  try {
    body = readFileSync(file, "utf8");
  } catch {
    continue;
  }
  const lines = body.split("\n");
  lines.forEach((text, i) => {
    if (/^\s*(\*|\/\/|#)/.test(text)) return;
    if (/\bpgSchema\s*\(/.test(text)) fail(file, i + 1, "declares a schema; an instance never adds tables");
  });
  for (const match of body.matchAll(ENTRY_SPECIFIER)) {
    if (entryProse(body, match.index)) continue;
    const specifier = match[2];
    if (entryMayImport(file, specifier)) continue;
    fail(file, body.slice(0, match.index).split("\n").length, `imports ${specifier}: the hosted entry may import the wiring under scripts/, the caller surface (@werunfoundry/api, and boot, connect and compose from @werunfoundry/core), or a node: module (decision 0084)`);
  }
}
/* /guard:hosted-entry-does-not-decide */

/* -- Decision 0025: the engine is consumed as published, never as a folder */

/**
 * A dependency on the engine names a version or a packed tarball. A folder —
 * `file:../kernel/core`, `link:`, `portal:`, `workspace:` — installs what the
 * workspace sees, not what is published: `exports` pointing at TypeScript
 * that is not installed, commands Node refuses to run under node_modules,
 * and `workspace:*` dependencies that mean nothing here. It fails at the
 * first command, far from the line that caused it; this says so at the line.
 */
const ENGINE = /^@werunfoundry\//;
const FOLDER = /^(link:|portal:|workspace:)|^file:(?!.*\.tgz$)/;

function refuseFolders(file, entries) {
  for (const [name, spec] of entries) {
    if (ENGINE.test(name) && typeof spec === "string" && FOLDER.test(spec)) {
      fail(file, 0, `${name} is "${spec}": the engine is consumed as a published version or a packed tarball, never a folder (decision 0025)`);
    }
  }
}

if (tracked.includes("package.json")) {
  try {
    const pkg = JSON.parse(readFileSync("package.json", "utf8"));
    for (const field of ["dependencies", "devDependencies", "optionalDependencies", "overrides"]) {
      refuseFolders("package.json", Object.entries(pkg[field] ?? {}));
    }
    refuseFolders("package.json", Object.entries(pkg.pnpm?.overrides ?? {}));
  } catch {
    /* an unparsable package.json is reported above */
  }
}
if (tracked.includes("pnpm-workspace.yaml")) {
  // One entry per line, `"@werunfoundry/x": "spec"` or unquoted; nothing else
  // in that file names the engine.
  const lines = readFileSync("pnpm-workspace.yaml", "utf8").split("\n");
  refuseFolders(
    "pnpm-workspace.yaml",
    lines.map((l) => l.match(/^\s*["']?(@werunfoundry\/[^"':\s]+)["']?\s*:\s*["']?([^"'\s#]+)["']?/)).filter(Boolean).map((m) => [m[1], m[2]]),
  );
}

if (failures.length === 0) {
  console.log(`instance: ok (${tracked.length} files)`);
  process.exit(0);
}

console.error(`\ninstance: ${failures.length} problem(s)\n`);
for (const f of failures) {
  console.error(`  ${f.line ? `${f.file}:${f.line}` : f.file}\n      ${f.msg}`);
}
console.error("\nDOCTRINE.md in the engine explains what belongs where.\n");
process.exit(1);
