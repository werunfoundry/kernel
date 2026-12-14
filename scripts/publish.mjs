#!/usr/bin/env node
/**
 * Publish the five engine packages for the current commit (decision 0073).
 *
 * The version is `0.1.0-main.g` and the first seven characters of HEAD — seven
 * cut from the commit, not git's abbreviated revision, which grows. The `g`
 * is why a sha of digits with a leading zero (`0123456`) is still a version:
 * without it, npm refuses the publish and the error does not say why.
 *
 * The version is applied to each package.json and is never committed. Each
 * publish step is idempotent: if that exact version is already on the
 * registry, the step leaves it and moves on (da505b2 — core landed, then
 * npm's transparency log returned 500 on relations; a re-run must not try
 * to republish core). The final assert still fails until all five resolve.
 * The registry itself says a package may take a few minutes to become
 * readable after it is published, so the check reads each version's
 * address again, at a short interval, and fails only when one is still
 * missing after three minutes. It prints how long the five took to appear.
 *
 *   node scripts/publish.mjs
 *
 * Needs NODE_AUTH_TOKEN (or the registry's equivalent) and a checkout of the
 * commit being published. Runs `pnpm publish`: the packages depend on each
 * other by `workspace:`, and only pnpm rewrites that to the version it is
 * publishing.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const kernel = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** The five, in dependency order — never the template. */
export const PACKAGES = [
  { dir: "core", name: "@werunfoundry/core" },
  { dir: "domains/relations", name: "@werunfoundry/relations" },
  { dir: "domains/acquisition", name: "@werunfoundry/acquisition" },
  { dir: "api", name: "@werunfoundry/api" },
  { dir: "adapters", name: "@werunfoundry/adapters" },
];

/**
 * The version a commit publishes under. Seven characters of the full sha, with
 * the `g` that makes a numeric leading-zero sha a legal prerelease identifier.
 */
export function versionOf(sha) {
  if (typeof sha !== "string" || !/^[0-9a-f]{7,}$/i.test(sha)) {
    throw new Error(`publish: need a git sha, got ${JSON.stringify(sha)}`);
  }
  return `0.1.0-main.g${sha.slice(0, 7).toLowerCase()}`;
}

function sh(cmd, args, cwd, opts = {}) {
  return spawnSync(cmd, args, {
    cwd,
    encoding: "utf8",
    env: process.env,
    ...opts,
  });
}

function setVersion(dir, version) {
  const path = join(kernel, dir, "package.json");
  const pkg = JSON.parse(readFileSync(path, "utf8"));
  pkg.version = version;
  writeFileSync(path, `${JSON.stringify(pkg, null, 2)}\n`);
}

/** The public registry. A version's address is this, the name, and the version. */
const REGISTRY = "https://registry.npmjs.org";

/**
 * How long a just-published version may stay unreadable, and how often the
 * check asks again. On 68470c9 the five publishes ran from 13:35:54 to
 * 13:36:29 and the versions were on the registry; the check that read once,
 * immediately, still failed. npm's own notice is a few minutes. Three
 * minutes is that notice, as a bound. Five seconds is short against it.
 */
export const CONFIRM_BOUND_MS = 3 * 60 * 1000;
export const CONFIRM_INTERVAL_MS = 5 * 1000;

/** The address of one published version, the document the registry serves for it. */
export function versionAddress(name, version) {
  return `${REGISTRY}/${encodeURIComponent(name)}/${version}`;
}

/** Seconds, rounded, as the check prints them: the wait is the measurement. */
export function formatWait(ms) {
  return `${Math.round(ms / 1000)}s`;
}

/**
 * What the check prints when the bound passes with a version still absent.
 * The reflex in front of a red job is to run it again. A re-run is safe:
 * each publish step skips a version already on the registry, and publishes
 * only what is absent. The assert stays red until the five resolve
 * (decision 0073: a sha is a version only when the five are present —
 * a missing read after the bound is still not a version).
 */
export function unreadableMessage(version, missing, elapsedMs) {
  return (
    `publish: ${version} is not a version — missing ${missing.join(", ")} after ${formatWait(elapsedMs)}. ` +
    `A sha is a version only when the five packages are on the registry at it (decision 0073). ` +
    `Re-run the job: steps skip versions already present, and the assert stays red until the five resolve.`
  );
}

/**
 * Whether the registry serves this version at its address. 200 with that
 * version is present. 404 is absent — the lag, not a failure. Any other
 * answer is an error: it is not the version being slow to appear.
 */
export async function readVersion(name, version, fetchImpl = fetch) {
  const address = versionAddress(name, version);
  let res;
  try {
    res = await fetchImpl(address, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    return { present: false, address, error: error instanceof Error ? error.message : String(error) };
  }
  if (res.status === 404) return { present: false, address };
  if (res.status !== 200) return { present: false, address, error: `${address} answered ${res.status}` };
  let body;
  try {
    body = await res.json();
  } catch (error) {
    return { present: false, address, error: error instanceof Error ? error.message : String(error) };
  }
  if (body?.version === version) return { present: true, address };
  return { present: false, address, error: `${address} did not carry version ${version}` };
}

/**
 * Read the five version addresses until each is present, or the bound
 * passes. The first read is immediate. A later read waits the interval,
 * and never past the bound. `read` and `sleep` are the seams a test
 * replaces; the command passes neither.
 */
export async function confirmVersions(names, version, deps = {}) {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const read = deps.read ?? ((name) => readVersion(name, version));
  const log = deps.log ?? ((line) => console.log(line));
  const bound = deps.boundMs ?? CONFIRM_BOUND_MS;
  const interval = deps.intervalMs ?? CONFIRM_INTERVAL_MS;
  const started = now();
  let missing = [...names];
  for (;;) {
    const still = [];
    for (const name of missing) {
      const seen = await read(name, version);
      if (seen.error) return { ok: false, error: { name, message: seen.error }, elapsedMs: now() - started };
      if (!seen.present) still.push(name);
    }
    missing = still;
    const elapsedMs = now() - started;
    if (missing.length === 0) {
      log(`publish: ${version} — the five are on the registry, after ${formatWait(elapsedMs)}`);
      return { ok: true, elapsedMs };
    }
    if (elapsedMs >= bound) {
      return { ok: false, missing, elapsedMs };
    }
    log(`publish: ${missing.join(", ")} not readable yet, after ${formatWait(elapsedMs)}`);
    await sleep(Math.min(interval, bound - elapsedMs));
  }
}

/**
 * Whether the registry already holds this name at this version. The seam a
 * test replaces so a present version does not call `pnpm publish`.
 */
export function onRegistry(name, version, run = sh) {
  const r = run("npm", ["view", `${name}@${version}`, "version"], kernel, {
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (r.status === 0 && (r.stdout ?? "").trim() === version) return { present: true };
  const err = `${r.stderr ?? ""}${r.stdout ?? ""}`;
  if (r.status !== 0 && /E404|404 Not Found|is not in this registry/i.test(err)) {
    return { present: false };
  }
  return { present: false, error: err.trim() || `npm view exited ${r.status}` };
}

/**
 * Holding tag while the five are still landing. `main` moves only after
 * every package is readable at this version — otherwise a mid-run failure
 * leaves `main` on a set no commit built (da505b2 published core alone).
 */
export const HOLD_TAG = "publishing";

/**
 * Publish one package, or skip it when that exact version is already on the
 * registry. Returns what happened so a test can hold the skip without a
 * registry. `exit` is the seam that stops the process on a hard failure.
 */
export function publishOne(dir, name, version, deps = {}) {
  const run = deps.run ?? sh;
  const ask = deps.onRegistry ?? ((n, v) => onRegistry(n, v, run));
  const log = deps.log ?? ((line) => console.log(line));
  const fail = deps.fail ?? ((line) => console.error(line));
  const exit = deps.exit ?? ((code) => process.exit(code));
  const cwd = join(kernel, dir);
  log(`\n— ${name}@${version}`);
  const seen = ask(name, version);
  if (seen.error) {
    fail(`publish: could not ask the registry about ${name}@${version}:\n${seen.error}`);
    exit(1);
    return { skipped: false, error: seen.error };
  }
  if (seen.present) {
    log(`already on the registry — leaving it`);
    return { skipped: true };
  }
  // --no-git-checks: the version was applied in place and is not committed.
  // --tag publishing: main is promoted only after the five are present.
  // --provenance: the registry attests the link to this commit (0073).
  // --access public: a scoped package is private by default; without it, 402.
  const r = run(
    "pnpm",
    ["publish", "--tag", HOLD_TAG, "--provenance", "--no-git-checks", "--access", "public"],
    cwd,
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  if (r.status !== 0) {
    fail(`publish: pnpm publish failed for ${name}@${version}`);
    if (r.stdout) process.stderr.write(r.stdout);
    if (r.stderr) process.stderr.write(r.stderr);
    exit(r.status ?? 1);
    return { skipped: false, error: `pnpm publish exited ${r.status}` };
  }
  if (r.stdout) process.stdout.write(r.stdout);
  if (r.stderr) process.stderr.write(r.stderr);
  log(`published under ${HOLD_TAG}`);
  return { skipped: false };
}

/** Point `main` at this version. Called only after the five are readable. */
export function promoteMain(name, version, run = sh) {
  const r = run("npm", ["dist-tag", "add", `${name}@${version}`, "main"], kernel, {
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (r.status !== 0) {
    return { ok: false, error: `${r.stderr ?? ""}${r.stdout ?? ""}`.trim() || `npm dist-tag exited ${r.status}` };
  }
  return { ok: true };
}

/**
 * Each package resolves at this version. A set where one is missing is
 * pin-able; this is what refuses that set after a publish, and what the
 * workflow runs again as its last step.
 */
export function assertResolved(names, version, run = sh) {
  const missing = [];
  for (const name of names) {
    const r = run("npm", ["view", `${name}@${version}`, "version"], kernel, {
      stdio: ["ignore", "pipe", "pipe"],
    });
    const got = (r.stdout ?? "").trim();
    if (r.status !== 0 || got !== version) missing.push(name);
  }
  if (missing.length === 0) return { ok: true };
  return {
    ok: false,
    missing,
    message:
      `publish: ${version} does not resolve for ${missing.join(", ")}. ` +
      `A sha is a version only when the five packages resolve at it (decision 0073).`,
  };
}

async function main() {
  const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: kernel, encoding: "utf8" }).trim();
  const version = versionOf(sha);
  const names = PACKAGES.map(({ name }) => name);

  // Workflow final step: re-check only. No publish, no tag move.
  if (process.argv.includes("--assert-resolved")) {
    console.log(`publish: assert ${version} resolves for the five`);
    const resolved = assertResolved(names, version);
    if (!resolved.ok) {
      console.error(resolved.message);
      process.exit(1);
    }
    console.log(`publish: ${version} — the five resolve`);
    return;
  }

  console.log(`publish: ${version} (commit ${sha})`);

  for (const { dir } of PACKAGES) setVersion(dir, version);

  for (const { dir, name } of PACKAGES) publishOne(dir, name, version);

  // A sha is a version only when the five are present (0073). Three of five
  // is not that commit; an instance that pinned them would run a mix no
  // commit built. The read waits out the registry's lag and says how long.
  const confirmed = await confirmVersions(names, version);
  if (!confirmed.ok) {
    if (confirmed.error) {
      console.error(`publish: could not confirm ${confirmed.error.name}@${version}:\n${confirmed.error.message}`);
    } else {
      console.error(unreadableMessage(version, confirmed.missing, confirmed.elapsedMs));
    }
    process.exit(1);
  }

  for (const name of names) {
    const promoted = promoteMain(name, version);
    if (!promoted.ok) {
      console.error(`publish: could not point main at ${name}@${version}:\n${promoted.error}`);
      process.exit(1);
    }
    console.log(`publish: main → ${name}@${version}`);
  }

  const resolved = assertResolved(names, version);
  if (!resolved.ok) {
    console.error(resolved.message);
    process.exit(1);
  }
  console.log(`publish: ${version} — the five resolve`);
}

const invoked = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) main();
