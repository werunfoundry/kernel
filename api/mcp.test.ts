/**
 * The MCP tool table matches the GET routes plus the acts a surface may
 * start. The guard is « a GET, or an act a surface may start »: propose_draft
 * still falls. The counter-witness removes one act name from the set; that
 * POST then fails, and the message still says that. The instance's token is
 * required on the surface itself — no host control sits between the request
 * and the refusal.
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

import { createMcp, tools, toolsAreGetsOrSurfaceActs } from "./mcp.js";
import { APPROVE_PATH, SURFACE_ACT_PATHS, queryFailure, routes } from "./server.js";

const here = import.meta.dirname;
const unguarded = join(here, `mcp-unguarded-${process.pid}.ts`);
const token = "t".repeat(40);

after(() => {
  rmSync(unguarded, { force: true });
});

describe("the MCP tool table", () => {
  it("names exactly the GET routes and the surface acts, and no other write", () => {
    const expected = [
      ...routes.filter((r) => r.method === "get").map((r) => `${r.method} ${r.path}`),
      ...[...SURFACE_ACT_PATHS].map((p) => `post ${p}`),
    ].sort();
    const named = tools.map((t) => `${t.method} ${t.path}`).sort();
    assert.deepEqual(named, expected);
    assert.ok(tools.some((t) => t.name === "approve" && t.method === "post" && t.path === APPROVE_PATH));
    assert.ok(!tools.some((t) => t.method === "post" && !SURFACE_ACT_PATHS.has(t.path)));
  });

  it("refuses a tool that is not a GET or a surface act", () => {
    const planted = [{ name: "propose_draft", method: "post" }];
    assert.throws(() => toolsAreGetsOrSurfaceActs(planted), /a GET, or an act a surface may start/);
    toolsAreGetsOrSurfaceActs(tools);
  });

  it("without one act name in the set, that planted write is refused and the message stands", async () => {
    // Counter-witness: remove only `enrol` from SURFACE_ACT_NAMES. enrol then
    // fails; the message still says « a GET, or an act a surface may start ».
    const source = readFileSync(join(here, "mcp.ts"), "utf8");
    const needle = 'if (path === ENROL_PATH) return "enrol";';
    assert.equal(source.split(needle).length, 2, "the enrol name is the one guard");
    const stripped = source.replace(needle, 'if (path === ENROL_PATH) return "enrol-removed";');
    writeFileSync(unguarded, stripped);
    const mod = (await import(pathToFileURL(unguarded).href + `?t=${Date.now()}`)) as {
      toolsAreGetsOrSurfaceActs: (table: { name: string; method: string }[]) => void;
    };
    assert.throws(() => mod.toolsAreGetsOrSurfaceActs([{ name: "enrol", method: "post" }]), /a GET, or an act a surface may start/);
    assert.throws(() => mod.toolsAreGetsOrSurfaceActs([{ name: "propose_draft", method: "post" }]), /a GET, or an act a surface may start/);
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
      const body = (await res.json()) as { refused: string; requestId: string };
      assert.equal(body.refused, "the instance's token is required");
      assert.equal(typeof body.requestId, "string");
    }
  });

  it("answers 200 with the instance's token — no host control in the path", async () => {
    const res = await call(token);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { result?: { serverInfo?: { name: string } } };
    assert.equal(body.result?.serverInfo?.name, "werunfoundry");
  });
});

const missingRun = "00000000-0000-4000-8000-000000000001";
/** The flag a 4xx sets. Without it, a missing run is a successful tool call. */
const errorGuard = "  const failed = reply.status >= 400;\n";

/** A database that finds no row. get_run then returns 404, which is the refusal under test. */
const noRows = {
  select: () => ({ from: () => ({ where: () => Promise.resolve([]) }) }),
} as unknown as Database;

function toolServer(mod: { createMcp: typeof createMcp }, db: Database = noRows): Promise<{ server: Server; origin: string }> {
  const server = createServer(
    mod.createMcp({ db, fingerprints: {} as Fingerprinter, domains: [] as DomainManifest[], token }),
  );
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ server, origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }));
  });
}

async function callToolNamed(
  origin: string,
  name: string,
  args: Record<string, unknown>,
  requestId = "mcp-run-1",
): Promise<{ isError?: boolean; content?: { text: string }[]; structuredContent?: { refused?: string; requestId?: string } }> {
  const res = await fetch(origin, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${token}`,
      "x-vercel-id": requestId,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  assert.equal(res.status, 200, await res.clone().text());
  const message = (await res.json()) as { result?: { isError?: boolean; content?: { text: string }[]; structuredContent?: { refused?: string; requestId?: string } } };
  assert.ok(message.result, JSON.stringify(message));
  return message.result;
}

async function callTool(origin: string, id: string) {
  return callToolNamed(origin, "get_run", { id });
}

describe("a refused tool is an error the client can see", () => {
  let server: Server;
  let origin = "";

  before(async () => {
    ({ server, origin } = await toolServer({ createMcp }));
  });

  after(async () => {
    await new Promise((r) => server.close(r));
    rmSync(join(here, `mcp-no-error-${process.pid}.ts`), { force: true });
  });

  it("a run that does not exist is isError, and the refusal stays in the text", async () => {
    const result = await callTool(origin, missingRun);
    assert.equal(result.isError, true);
    const text = result.content?.[0]?.text ?? "";
    assert.match(text, /"refused":"no such run"/);
    assert.equal(result.structuredContent?.refused, "no such run");
    assert.equal(result.structuredContent?.requestId, "mcp-run-1");
    assert.equal(text.includes("mcp-run-1"), true);
  });

  it("without the status check, the same missing run is a successful tool call", async () => {
    const source = readFileSync(join(here, "mcp.ts"), "utf8");
    assert.equal(source.split(errorGuard).length, 2, "isError is set from the status in one place");
    const unguarded = join(here, `mcp-no-error-${process.pid}.ts`);
    writeFileSync(unguarded, source.replace(errorGuard, "  const failed = false;\n"));
    const mod = (await import(pathToFileURL(unguarded).href + `?t=${Date.now()}`)) as { createMcp: typeof createMcp };
    const lone = await toolServer(mod);
    try {
      const result = await callTool(lone.origin, missingRun);
      assert.notEqual(result.isError, true);
      assert.match(result.content?.[0]?.text ?? "", /"refused":"no such run"/);
      assert.equal(result.structuredContent?.refused, "no such run");
    } finally {
      rmSync(unguarded, { force: true });
      await new Promise((r) => lone.server.close(r));
    }
  });
});

describe("the MCP catch keeps the thrown message on the line only", () => {
  it("answers with the generic sentence and logs what was thrown", async () => {
    const handler = createMcp({ db: {} as Database, fingerprints: {} as Fingerprinter, domains: [] as DomainManifest[], token });
    const lines: string[] = [];
    const previous = console.log;
    console.log = (...args: unknown[]) => {
      lines.push(args.map(String).join(" "));
    };
    let status = 0;
    let raw = "";
    let sent = false;
    const done = new Promise<void>((resolve) => {
      const res = {
        get headersSent() {
          return sent;
        },
        writeHead(code: number) {
          status = code;
          sent = true;
        },
        end(body?: string) {
          raw = body ?? "";
          resolve();
        },
      };
      handler({ method: "POST", url: "/mcp", headers: { authorization: `Bearer ${token}`, "x-vercel-id": "mcp-fail-1" } } as unknown as import("node:http").IncomingMessage, res as unknown as import("node:http").ServerResponse);
    });
    try {
      await done;
    } finally {
      console.log = previous;
    }
    const body = JSON.parse(raw) as { refused: string; requestId: string };
    assert.equal(status, 500);
    assert.equal(body.refused, "the MCP surface failed");
    assert.equal(body.requestId, "mcp-fail-1");
    assert.equal(raw.includes("is not a function"), false, raw);
    assert.equal(lines.length, 1, lines.join("\n"));
    assert.match(lines[0] ?? "", /refusal POST \/mcp 500 .*is not a function mcp-fail-1$/);
    assert.equal(lines[0]?.includes(token), false, lines[0]);
  });
});

describe("a falling query on a tool is not a refusal", () => {
  it("returns the driver's code and message, and logs query", async () => {
    const cause = Object.assign(new Error('column "failure_reason" does not exist'), { code: "42703" });
    const wrapped = Object.assign(new Error('Failed query: select "failure_reason" from "acquisition"."draft"\nparams:'), { cause });
    assert.deepEqual(queryFailure(wrapped), { code: "42703", message: 'column "failure_reason" does not exist' });

    const failing = {
      select: () => ({
        from: () => ({
          innerJoin: () => ({
            leftJoin: () => ({
              $dynamic: () => ({
                where: () => ({
                  orderBy: () => ({
                    limit: () => Promise.reject(wrapped),
                  }),
                }),
              }),
            }),
          }),
        }),
      }),
    } as unknown as Database;

    const lines: string[] = [];
    const previous = console.log;
    console.log = (...args: unknown[]) => {
      lines.push(args.map(String).join(" "));
    };
    const lone = await toolServer({ createMcp }, failing);
    try {
      const result = await callToolNamed(lone.origin, "list_drafts", { state: "awaiting_review" });
      assert.equal(result.isError, true);
      assert.match(result.content?.[0]?.text ?? "", /42703/);
      assert.match(result.content?.[0]?.text ?? "", /failure_reason/);
      assert.equal((result.content?.[0]?.text ?? "").includes("Failed query"), false);
      assert.equal(result.structuredContent?.refused, '42703 column "failure_reason" does not exist');
      assert.equal(lines.length, 1, lines.join("\n"));
      assert.match(lines[0] ?? "", /^query POST \/ 500 42703 column "failure_reason" does not exist /);
      assert.equal(lines[0]?.startsWith("refusal"), false);
    } finally {
      console.log = previous;
      await new Promise((r) => lone.server.close(r));
    }
  });
});
