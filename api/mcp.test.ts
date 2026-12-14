/**
 * The MCP tool table matches the read routes, and only GET. The GET check is
 * counter-checked by removing only that check: the same planted write tool
 * is then accepted. The instance's token is required on the surface itself —
 * no host control sits between the request and the refusal.
 */

import { strict as assert } from "node:assert";
import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, describe, it } from "node:test";

import type { DomainManifest } from "@werunfoundry/core/manifest/types";
import type { Fingerprinter } from "@werunfoundry/core/runtime/fingerprint";
import type { Database } from "@werunfoundry/core/runtime/run";

import { createMcp, tools, toolsAreReads } from "./mcp.js";
import { routes } from "./server.js";

const here = import.meta.dirname;
const unguarded = join(here, `mcp-unguarded-${process.pid}.ts`);
const token = "t".repeat(40);

after(() => {
  rmSync(unguarded, { force: true });
});

describe("the MCP tool table", () => {
  it("names exactly the GET routes, and no write", () => {
    const reads = routes.filter((r) => r.method === "get").map((r) => `${r.method} ${r.path}`).sort();
    const named = tools.map((t) => `${t.method} ${t.path}`).sort();
    assert.deepEqual(named, reads);
    assert.ok(!routes.some((r) => r.method === "post" && tools.some((t) => t.path === r.path && t.method === r.method)));
  });

  it("refuses a tool that is not a GET", () => {
    const planted = [{ name: "propose_draft", method: "post" }];
    assert.throws(() => toolsAreReads(planted), /only GET/);
    toolsAreReads(tools);
  });

  it("without the GET check, the same planted write is not refused", async () => {
    // Counter-witness: a copy of mcp.ts with only the method test removed.
    // The plant the witness refuses is then accepted.
    const source = readFileSync(join(here, "mcp.ts"), "utf8");
    const stripped = source.replace(/if \(t\.method\.toLowerCase\(\) !== "get"\) \{\n[\s\S]*?\n    \}\n/, "");
    assert.notEqual(stripped, source, "the GET check was present to remove");
    writeFileSync(unguarded, stripped);
    const mod = (await import(pathToFileURL(unguarded).href + `?t=${Date.now()}`)) as {
      toolsAreReads: (table: { name: string; method: string }[]) => void;
    };
    assert.doesNotThrow(() => mod.toolsAreReads([{ name: "propose_draft", method: "post" }]));
  });
});

describe("createMcp verifies the instance's token itself", () => {
  let server: Server;
  let origin = "";

  before(async () => {
    // No host control: the handler is createMcp alone. Stubs never run if auth refuses.
    const handler = createMcp({
      db: {} as Database,
      fingerprints: {} as Fingerprinter,
      domains: [] as DomainManifest[],
      token,
    });
    server = createServer(handler);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    await new Promise((r) => server.close(r));
  });

  const call = (auth: string | null) =>
    fetch(origin, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(auth === null ? {} : { authorization: `Bearer ${auth}` }),
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "witness", version: "0" },
        },
      }),
    });

  it("refuses to exist without a token long enough to be one", () => {
    assert.throws(
      () => createMcp({ db: {} as Database, fingerprints: {} as Fingerprinter, domains: [], token: "short" }),
      /at least 32/,
    );
  });

  it("answers 401 without a token, and with another", async () => {
    for (const auth of [null, "x".repeat(40)]) {
      const res = await call(auth);
      assert.equal(res.status, 401, auth === null ? "no token" : "another token");
      assert.deepEqual(await res.json(), { refused: "the instance's token is required" });
    }
  });

  it("answers 200 with the instance's token — no host control in the path", async () => {
    const res = await call(token);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { result?: { serverInfo?: { name: string } } };
    assert.equal(body.result?.serverInfo?.name, "werunfoundry");
  });
});
