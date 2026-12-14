/**
 * The version a commit publishes under (decision 0073).
 *
 * The `g` is not decoration: a prerelease identifier of digits alone with a
 * leading zero is not a version. Without the letter, a sha like `0123456`
 * fails the publish and the error does not say why. This loads the semver
 * npm ships, so removing the `g` fails here before it fails on the registry.
 */

import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { describe, it } from "node:test";

import {
  assertResolved,
  confirmVersions,
  formatWait,
  HOLD_TAG,
  PACKAGES,
  promoteMain,
  publishOne,
  readVersion,
  unreadableMessage,
  versionAddress,
  versionOf,
} from "./publish.mjs";

const require = createRequire(import.meta.url);
const npmRoot = execFileSync("npm", ["root", "-g"], { encoding: "utf8" }).trim();
const semver = require(join(npmRoot, "npm/node_modules/semver"));

describe("versionOf — 0.1.0-main.g and seven characters of the commit", () => {
  it("cuts seven characters and prefixes g", () => {
    assert.equal(versionOf("abcdef0123456789"), "0.1.0-main.gabcdef0");
    assert.equal(versionOf("ABCDEF0"), "0.1.0-main.gabcdef0");
  });

  it("refuses a short or empty sha", () => {
    assert.throws(() => versionOf("abc"), /git sha/);
    assert.throws(() => versionOf(""), /git sha/);
  });
});

describe("the g keeps a numeric leading-zero sha a legal version", () => {
  it("rejects 0.1.0-main.0123456 and accepts 0.1.0-main.g0123456", () => {
    assert.equal(semver.valid("0.1.0-main.0123456"), null);
    assert.equal(semver.valid("0.1.0-main.g0123456"), "0.1.0-main.g0123456");
  });

  it("versionOf(0123456…) is what semver accepts", () => {
    const v = versionOf("0123456789abcdef");
    assert.equal(v, "0.1.0-main.g0123456");
    assert.equal(semver.valid(v), v);
  });
});

const FIVE = PACKAGES.map(({ name }) => name);
const PUBLISHED = "0.1.0-main.g68470c9";

describe("versionAddress — the document the registry serves for one version", () => {
  it("names the registry, the package, and the version", () => {
    assert.equal(
      versionAddress("@werunfoundry/core", PUBLISHED),
      `https://registry.npmjs.org/${encodeURIComponent("@werunfoundry/core")}/${PUBLISHED}`,
    );
  });
});

describe("readVersion — 200 is present, 404 is the lag", () => {
  const fetchStatus = (status, body) => async (address) => {
    assert.match(address, /registry\.npmjs\.org/);
    return { status, json: async () => body };
  };

  it("reads a 200 that carries the version as present", async () => {
    const seen = await readVersion("@werunfoundry/core", PUBLISHED, fetchStatus(200, { version: PUBLISHED }));
    assert.equal(seen.present, true);
    assert.equal(seen.error, undefined);
  });

  it("reads a 404 as absent, not as an error", async () => {
    const seen = await readVersion("@werunfoundry/core", PUBLISHED, fetchStatus(404, { error: "Not found" }));
    assert.deepEqual(seen, { present: false, address: versionAddress("@werunfoundry/core", PUBLISHED) });
  });

  it("reads any other answer as an error", async () => {
    const seen = await readVersion("@werunfoundry/core", PUBLISHED, fetchStatus(500, {}));
    assert.match(seen.error, /answered 500/);
  });
});

describe("confirmVersions — the registry may take a few minutes", () => {
  /** A clock the test moves. Sleep past the bound throws: that is the guard. */
  function clock({ boundMs = 180_000, intervalMs = 5_000 } = {}) {
    let t = 0;
    let sleeps = 0;
    const lines = [];
    return {
      lines,
      sleeps: () => sleeps,
      now: () => t,
      log: (line) => lines.push(line),
      boundMs,
      intervalMs,
      sleep: async (ms) => {
        sleeps += 1;
        if (sleeps > boundMs / intervalMs + 2) throw new Error("the bound was not applied");
        t += ms;
      },
    };
  }

  it("prints the wait when the five are already readable", async () => {
    const time = clock();
    const seen = await confirmVersions(FIVE, PUBLISHED, { ...time, read: async () => ({ present: true }) });
    assert.equal(seen.ok, true);
    assert.equal(seen.elapsedMs, 0);
    assert.equal(time.sleeps(), 0);
    assert.equal(time.lines.at(-1), `publish: ${PUBLISHED} — the five are on the registry, after 0s`);
  });

  it("reads again until the five appear, and the printed time is the wait", async () => {
    const time = clock();
    let round = 0;
    const seen = await confirmVersions(FIVE, PUBLISHED, {
      ...time,
      read: async () => {
        const present = round >= FIVE.length;
        round += 1;
        return { present };
      },
    });
    assert.equal(seen.ok, true);
    assert.equal(seen.elapsedMs, 5_000);
    assert.equal(formatWait(seen.elapsedMs), "5s");
    assert.match(time.lines.at(-1), /after 5s$/);
    assert.match(time.lines[0], /not readable yet, after 0s/);
  });

  it("fails when one is still missing at the bound, and does not wait past it", async () => {
    const time = clock();
    const seen = await confirmVersions(FIVE, PUBLISHED, {
      ...time,
      read: async (name) => ({ present: name !== "@werunfoundry/api" }),
    });
    assert.equal(seen.ok, false);
    assert.deepEqual(seen.missing, ["@werunfoundry/api"]);
    assert.equal(seen.elapsedMs, 180_000);
    assert.equal(formatWait(seen.elapsedMs), "180s");
    // 180s / 5s. One more sleep would be past the bound; the throw above is
    // what this test becomes if the bound is removed.
    assert.equal(time.sleeps(), 36);
    assert.match(
      unreadableMessage(PUBLISHED, seen.missing, seen.elapsedMs),
      /Re-run the job: steps skip versions already present, and the assert stays red until the five resolve\./,
    );
  });

  it("stops on an answer that is not absence, without waiting out the bound", async () => {
    const time = clock();
    const seen = await confirmVersions(FIVE, PUBLISHED, {
      ...time,
      read: async () => ({ present: false, error: "answered 500" }),
    });
    assert.equal(seen.ok, false);
    assert.equal(seen.error.message, "answered 500");
    assert.equal(time.sleeps(), 0);
  });
});

describe("main moves only after the five resolve", () => {
  it("holds under publishing, not main", () => {
    assert.equal(HOLD_TAG, "publishing");
  });

  it("assertResolved passes when every package answers the version", () => {
    const run = (_cmd, args) => {
      const spec = args[1];
      const name = spec.slice(0, spec.lastIndexOf("@"));
      assert.ok(FIVE.includes(name), spec);
      return { status: 0, stdout: `${PUBLISHED}\n`, stderr: "" };
    };
    assert.deepEqual(assertResolved(FIVE, PUBLISHED, run), { ok: true });
  });

  it("assertResolved fails when one package is missing — the da505b2 shape", () => {
    const run = (_cmd, args) => {
      const spec = args[1];
      if (spec.startsWith("@werunfoundry/api@")) return { status: 1, stdout: "", stderr: "E404" };
      return { status: 0, stdout: `${PUBLISHED}\n`, stderr: "" };
    };
    const seen = assertResolved(FIVE, PUBLISHED, run);
    assert.equal(seen.ok, false);
    assert.deepEqual(seen.missing, ["@werunfoundry/api"]);
    assert.match(seen.message, /does not resolve/);
  });

  it("promoteMain points main at the version", () => {
    const calls = [];
    const run = (cmd, args) => {
      calls.push([cmd, ...args]);
      return { status: 0, stdout: "", stderr: "" };
    };
    assert.deepEqual(promoteMain("@werunfoundry/core", PUBLISHED, run), { ok: true });
    assert.deepEqual(calls, [["npm", "dist-tag", "add", `@werunfoundry/core@${PUBLISHED}`, "main"]]);
  });
});

describe("idempotent publish — a present version is left alone", () => {
  // da505b2: core was on the registry, relations hit TLOG_CREATE_ENTRY_ERROR.
  // Re-running must skip core and keep the assert red until the five resolve.

  it("skips pnpm publish when that exact version is already on the registry", () => {
    const calls = [];
    const lines = [];
    const result = publishOne("core", "@werunfoundry/core", PUBLISHED, {
      onRegistry: () => ({ present: true }),
      run: (cmd, args) => {
        calls.push([cmd, ...args]);
        return { status: 0, stdout: "", stderr: "" };
      },
      log: (line) => lines.push(line),
      exit: (code) => {
        throw new Error(`exit ${code}`);
      },
    });
    assert.deepEqual(result, { skipped: true });
    assert.equal(calls.length, 0);
    assert.match(lines.join("\n"), /already on the registry/);
  });

  it("publishes under the holding tag when the version is absent", () => {
    const calls = [];
    const result = publishOne("domains/relations", "@werunfoundry/relations", PUBLISHED, {
      onRegistry: () => ({ present: false }),
      run: (cmd, args) => {
        calls.push([cmd, ...args]);
        return { status: 0, stdout: "ok\n", stderr: "" };
      },
      log: () => {},
      exit: (code) => {
        throw new Error(`exit ${code}`);
      },
    });
    assert.deepEqual(result, { skipped: false });
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].slice(0, 2), ["pnpm", "publish"]);
    assert.ok(calls[0].includes(HOLD_TAG));
  });

  it("assert stays red while the five do not all resolve — even after a skip", () => {
    const present = new Set(["@werunfoundry/core"]);
    const run = (_cmd, args) => {
      const spec = args[1];
      const name = spec.slice(0, spec.lastIndexOf("@"));
      if (present.has(name)) return { status: 0, stdout: `${PUBLISHED}\n`, stderr: "" };
      return { status: 1, stdout: "", stderr: "E404" };
    };
    // One already published does not make the job green.
    assert.deepEqual(publishOne("core", "@werunfoundry/core", PUBLISHED, {
      onRegistry: () => ({ present: true }),
      run,
      log: () => {},
      exit: () => {
        throw new Error("exit");
      },
    }), { skipped: true });
    const seen = assertResolved(FIVE, PUBLISHED, run);
    assert.equal(seen.ok, false);
    assert.deepEqual(seen.missing, [
      "@werunfoundry/relations",
      "@werunfoundry/acquisition",
      "@werunfoundry/api",
      "@werunfoundry/adapters",
    ]);
  });
});
