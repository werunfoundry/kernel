#!/usr/bin/env node
/**
 * Publish the five engine packages for the current commit (decision 0073).
 *
 * The version is `0.1.0-main.g` and the first seven characters of HEAD — seven
 * cut from the commit, not git's abbreviated revision, which grows. The `g`
 * is why a sha of digits with a leading zero (`0123456`) is still a version:
 * without it, npm refuses the publish and the error does not say why.
 *
 * The version is applied to each package.json and is never committed. A re-run
 * finds packages already at that version and continues; it publishes what is
 * absent. A sha is a version only when the five are present. The registry
 * itself says a package may take a few minutes to become readable after it
 * is published, so the check reads each version's address again, at a short
 * interval, and fails only when one is still missing after three minutes.
 * It prints how long the five took to appear.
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
 * The reflex in front of a red job is to run it again. Here that publishes
 * the same immutable version a second time, and the registry refuses it.
 * One sentence says so (decision 0073: a sha is a version only when the
 * five are present — a missing read is not a missing publish).
 */
export function unreadableMessage(version, missing, elapsedMs) {
  return (
    `publish: ${version} is not a version — missing ${missing.join(", ")} after ${formatWait(elapsedMs)}. ` +
    `A sha is a version only when the five packages are on the registry at it (decision 0073). ` +
    `The five packages are probably published. Versions are immutable, and re-running the job will be refused by the registry.`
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

/** Whether the registry already holds this name at this version. */
function onRegistry(name, version) {
  const r = sh("npm", ["view", `${name}@${version}`, "version"], kernel);
  if (r.status === 0 && r.stdout.trim() === version) return { present: true };
  const err = `${r.stderr ?? ""}${r.stdout ?? ""}`;
  if (r.status !== 0 && /E404|404 Not Found|is not in this registry/i.test(err)) {
    return { present: false };
  }
  return { present: false, error: err.trim() || `npm view exited ${r.status}` };
}

function publishOne(dir, name, version) {
  const cwd = join(kernel, dir);
  console.log(`\n— ${name}@${version}`);
  const seen = onRegistry(name, version);
  if (seen.error) {
    console.error(`publish: could not ask the registry about ${name}@${version}:\n${seen.error}`);
    process.exit(1);
  }
  if (seen.present) {
    console.log(`already on the registry — leaving it`);
    return;
  }
  // --no-git-checks: the version was applied in place and is not committed.
  // --tag main: without it, npm moves latest, including for a prerelease.
  // --provenance: the registry attests the link to this commit (0073).
  // --access public: a scoped package is private by default; without it, 402.
  const r = sh(
    "pnpm",
    ["publish", "--tag", "main", "--provenance", "--no-git-checks", "--access", "public"],
    cwd,
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  if (r.status !== 0) {
    console.error(`publish: pnpm publish failed for ${name}@${version}`);
    if (r.stdout) process.stderr.write(r.stdout);
    if (r.stderr) process.stderr.write(r.stderr);
    process.exit(r.status ?? 1);
  }
  if (r.stdout) process.stdout.write(r.stdout);
  if (r.stderr) process.stderr.write(r.stderr);
  console.log(`published`);
}

async function main() {
  const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: kernel, encoding: "utf8" }).trim();
  const version = versionOf(sha);
  console.log(`publish: ${version} (commit ${sha})`);

  for (const { dir } of PACKAGES) setVersion(dir, version);

  for (const { dir, name } of PACKAGES) publishOne(dir, name, version);

  // A sha is a version only when the five are present (0073). Three of five
  // is not that commit; an instance that pinned them would run a mix no
  // commit built. The read waits out the registry's lag and says how long.
  const confirmed = await confirmVersions(
    PACKAGES.map(({ name }) => name),
    version,
  );
  if (!confirmed.ok) {
    if (confirmed.error) {
      console.error(`publish: could not confirm ${confirmed.error.name}@${version}:\n${confirmed.error.message}`);
    } else {
      console.error(unreadableMessage(version, confirmed.missing, confirmed.elapsedMs));
    }
    process.exit(1);
  }
}

const invoked = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) main();
