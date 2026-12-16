/**
 * Tests for the HTTP API (decision 0040): over a real socket, against a real
 * database. The token is required on every route, a person cannot act, and
 * the routes served are exactly the ones the OpenAPI document describes.
 */

import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, beforeEach, describe, it } from "node:test";

import { drizzle } from "drizzle-orm/node-postgres";
import { Client } from "pg";

import { identityVocabulary } from "@werunfoundry/core/identity";
import { loadDomain } from "@werunfoundry/core/manifest/load";
import { fingerprinter, generateSecret } from "@werunfoundry/core/runtime/fingerprint";
import type { Database } from "@werunfoundry/core/runtime/run";

import { tools } from "./mcp.js";
import { createApi, logRefusal, routes } from "./server.js";

const base = process.env.TEST_DATABASE_URL;
const database = `kernel_api_${process.pid}`;
const token = "t".repeat(40);
let admin: Client;
let client: Client;
let server: Server;
let origin = "";

const domains = ["relations", "acquisition"].map((d) => loadDomain(join(import.meta.dirname, `../domains/${d}/domain.yaml`)).manifest!);
/** The register's reader, under one version whose secret is held (0055). */
const fingerprints = fingerprinter("T1", { T1: generateSecret() }, [], identityVocabulary(domains));
const spec = JSON.parse(readFileSync(join(import.meta.dirname, "openapi.json"), "utf8")) as {
  paths: Record<string, Record<string, unknown>>;
  components: { schemas: { Run: { properties: Record<string, unknown>; required: string[] } } };
};
/** The two destructurings that put `summary` on the wire (0091). */
const listRunFields =
  "{ id, processKey: key, status, actorType, actorId, dryRun, startedAt, finishedAt, error, summary }";
const getRunFields =
  "{ id, processKey, status, actorType, actorId, dryRun, startedAt, finishedAt, error, summary }";
const listRunFieldsWithoutSummary =
  "{ id, processKey: key, status, actorType, actorId, dryRun, startedAt, finishedAt, error }";
const getRunFieldsWithoutSummary =
  "{ id, processKey, status, actorType, actorId, dryRun, startedAt, finishedAt, error }";

before(async () => {
  if (!base) return;
  admin = new Client({ connectionString: base });
  await admin.connect();
  await admin.query(`create database ${database}`);
  const url = new URL(base);
  url.pathname = `/${database}`;
  client = new Client({ connectionString: url.toString() });
  await client.connect();
  for (const layer of ["../core", "../domains/relations", "../domains/acquisition"]) {
    const dir = join(import.meta.dirname, layer, "db/migrations");
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await client.query(readFileSync(join(dir, f), "utf8"));
  }
  server = createServer(createApi({ db: drizzle(client) as unknown as Database, fingerprints, domains, token }));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise((r) => (server ? server.close(r) : r(undefined)));
  await client?.end();
  if (admin) {
    await admin.query(`drop database if exists ${database} with (force)`);
    await admin.end();
  }
});

beforeEach(async () => {
  if (client) await client.query("truncate acquisition.draft, relations.person, core.experiment, core.run cascade");
});

const call = (method: string, path: string, opts: { body?: unknown; auth?: string | null } = {}) =>
  fetch(`${origin}${path}`, {
    method,
    headers: {
      ...(opts.auth === null ? {} : { authorization: `Bearer ${opts.auth ?? token}` }),
      ...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
    },
    ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
  });
const rows = async (sql: string, params: unknown[] = []) => (await client.query(sql, params)).rows;
const concrete = (path: string) => path.replace(/\{id\}/g, "00000000-0000-4000-8000-000000000000");

async function fixtures() {
  const [{ id: personId }] = await rows("insert into relations.person (email) values ('ada@example.com') returning id");
  const [{ id: experimentId }] = await rows("insert into core.experiment (slug, type, hypothesis_ref, status) values ('e', 'campaign', 'https://example.com/h', 'running') returning id");
  return { personId, experimentId };
}

describe("the contract", () => {
  it("serves exactly the operations the OpenAPI document describes", () => {
    const documented = Object.entries(spec.paths).flatMap(([path, ops]) => Object.keys(ops).map((m) => `${m} ${path}`)).sort();
    assert.deepEqual(routes.map((r) => `${r.method} ${r.path}`).sort(), documented);
  });

  it("documents every field the run routes return, including summary", () => {
    // Paths use OpenAPI's operation `summary`; the run row's counts live under
    // components.schemas.Run.properties.summary — different keys, same word.
    assert.ok(spec.paths["/v1/runs"]?.get && "summary" in (spec.paths["/v1/runs"]!.get as object));
    assert.ok(spec.paths["/v1/runs/{id}"]?.get && "summary" in (spec.paths["/v1/runs/{id}"]!.get as object));
    assert.ok("summary" in spec.components.schemas.Run.properties);
    assert.ok(spec.components.schemas.Run.required.includes("summary"));
    const source = readFileSync(join(import.meta.dirname, "server.ts"), "utf8");
    assert.equal(source.split(listRunFields).length, 2, "listRuns destructures summary into each run");
    // Destructuring and the returned body use the same shape — two sites.
    assert.equal(source.split(getRunFields).length, 3, "getRun names summary in the destructuring and the body");
  });

  it("exposes every GET route as an MCP tool, and no write", () => {
    const reads = routes.filter((r) => r.method === "get").map((r) => `${r.method} ${r.path}`).sort();
    assert.deepEqual(tools.map((t) => `${t.method} ${t.path}`).sort(), reads);
  });

  it("refuses to exist without a token long enough to be one", () => {
    assert.throws(() => createApi({ db: {} as Database, fingerprints, domains, token: "short" }), /at least 32/);
  });
});

describe("the API", { skip: base ? false : "TEST_DATABASE_URL is not set" }, () => {
  it("refuses every operation without the instance's token, or with another", async () => {
    for (const r of routes) {
      for (const auth of [null, "x".repeat(40)]) {
        const res = await call(r.method.toUpperCase(), concrete(r.path) + (r.path === "/v1/drafts" ? "?state=approved" : ""), { auth, ...(r.method === "post" ? { body: {} } : {}) });
        assert.equal(res.status, 401, `${r.method} ${r.path} with ${auth === null ? "no token" : "another token"}`);
      }
    }
  });

  it("answers with the token", async () => {
    assert.deepEqual(await (await call("GET", "/v1/health")).json(), { ok: true });
  });

  it("lets an agent propose a draft, which waits on its lane", async () => {
    const { personId, experimentId } = await fixtures();
    const res = await call("POST", "/v1/drafts", { body: { experimentId, personId, step: 1, renderedBody: "Hello", autonomyAfter: 5, actor: { type: "agent", id: "writer" } } });
    assert.equal(res.status, 201);
    const body = (await res.json()) as { outcome: string; draft: { state: string } };
    assert.deepEqual([body.outcome, body.draft.state], ["awaiting_review", "awaiting_review"]);
    const listed = (await (await call("GET", "/v1/drafts?state=awaiting_review")).json()) as { drafts: unknown[] };
    assert.equal(listed.drafts.length, 1);
  });

  it("lets a reactive lane approve an agent's reply when the person reached us inside the window (decision 0042)", async () => {
    const { personId, experimentId } = await fixtures();
    await client.query("update core.experiment set lane = 'reactive' where id = $1", [experimentId]);
    const [{ id: templateId }] = await rows("insert into acquisition.template (experiment_id, variant, step, channel, body) values ($1, 'a', 1, 'email', 'Hello') returning id", [experimentId]);
    await client.query(
      "insert into relations.touch (person_id, channel, direction, unsolicited, provider, provider_event_id, occurred_at, actor_type) values ($1, 'email', 'inbound', false, 'memory', 'r1', now(), 'system')",
      [personId],
    );
    const res = await call("POST", "/v1/drafts", { body: { experimentId, personId, step: 1, templateId, renderedBody: "Thanks", autonomyAfter: 5, reactiveWithinMinutes: 60, actor: { type: "agent" } } });
    assert.equal(res.status, 201);
    assert.deepEqual(((await res.json()) as { draft: { decidedBy: string } }).draft.decidedBy, "lane:reactive");
  });

  it("refuses a person as the actor, and writes nothing", async () => {
    const { personId, experimentId } = await fixtures();
    const res = await call("POST", "/v1/drafts", { body: { experimentId, personId, step: 1, renderedBody: "Hello", autonomyAfter: 5, actor: { type: "human", id: "someone" } } });
    assert.equal(res.status, 403);
    assert.equal((await rows("select count(*)::int as n from acquisition.draft"))[0].n, 0);
  });

  it("refuses a body with a field the operation does not take", async () => {
    const { personId, experimentId } = await fixtures();
    const res = await call("POST", "/v1/drafts", { body: { experimentId, personId, step: 1, renderedBody: "Hello", autonomyAfter: 5, actor: { type: "agent" }, state: "approved" } });
    assert.equal(res.status, 400);
  });

  it("shows the erasure plan, and changes nothing", async () => {
    const { personId } = await fixtures();
    const res = await call("GET", `/v1/people/${personId}/erasure`);
    const { steps, notReached } = (await res.json()) as { steps: { table: string; rows: number }[]; notReached: string[] };
    assert.deepEqual(steps.find((s) => s.table === "person"), { domain: "relations", table: "person", column: "id", do: "delete", rows: 1 });
    assert.deepEqual(steps.find((s) => s.table === "sourcing_result"), { domain: "acquisition", table: "sourcing_result", column: "person_id", keys: "person", do: "anonymise", rows: 0, byKeys: 0 });
    assert.ok(notReached.some((n) => n.startsWith("backups")) && notReached.some((n) => n.includes("opt-out")), "the plan says what it does not reach (0049)");
    // Since 0056 erasure suspends at the sequencer first; what a suspension leaves is said instead.
    assert.ok(!notReached.some((n) => n.startsWith("the sequencer:")), "the plan still says erasure does not reach the sequencer");
    assert.ok(notReached.some((n) => n.startsWith("the sequencer's steps already on their way")) && notReached.some((n) => n.startsWith("what the provider keeps")), "the plan does not say what a suspension leaves (0056)");
    assert.equal((await rows("select count(*)::int as n from relations.person"))[0].n, 1);
  });

  it("reads a run, and says when there is none", async () => {
    const [{ id }] = await rows("insert into core.run (process_key, trigger, actor_type) values ('t', 'cli', 'system') returning id");
    assert.equal(((await (await call("GET", `/v1/runs/${id}`)).json()) as { processKey: string }).processKey, "t");
    assert.equal((await call("GET", concrete("/v1/runs/{id}"))).status, 404);
  });

  it("returns a run's summary object, and null when the column is null — never omits the field", async () => {
    const counts = { candidates: 10, kept: 3, companyPass: { examined: 5 } };
    const [{ id: withSummary }] = await rows(
      "insert into core.run (process_key, trigger, actor_type, status, summary) values ('sum.obj', 'cli', 'system', 'succeeded', $1::jsonb) returning id",
      [JSON.stringify(counts)],
    );
    const [{ id: without }] = await rows(
      "insert into core.run (process_key, trigger, actor_type, status) values ('sum.null', 'cli', 'system', 'succeeded') returning id",
    );
    const got = (await (await call("GET", `/v1/runs/${withSummary}`)).json()) as Record<string, unknown>;
    assert.deepEqual(got.summary, counts);
    assert.ok(Object.keys(got).includes("summary"), "summary was absent from the body");
    assert.deepEqual(Object.keys(got).sort(), Object.keys(spec.components.schemas.Run.properties).sort());

    const empty = (await (await call("GET", `/v1/runs/${without}`)).json()) as Record<string, unknown>;
    assert.equal(empty.summary, null);
    assert.ok(Object.keys(empty).includes("summary"), "a null summary omitted the field");

    const listed = (await (await call("GET", "/v1/runs?processKey=sum.obj")).json()) as { runs: Record<string, unknown>[] };
    assert.equal(listed.runs.length, 1);
    assert.deepEqual(listed.runs[0]?.summary, counts);
    const listedNull = (await (await call("GET", "/v1/runs?processKey=sum.null")).json()) as { runs: Record<string, unknown>[] };
    assert.equal(listedNull.runs[0]?.summary, null);
    assert.ok(Object.keys(listedNull.runs[0] ?? {}).includes("summary"));
  });

  it("without summary in the destructuring, the response no longer carries the field", async () => {
    // Contre-témoin: remove only summary from both handlers' destructuring and
    // returned literals. The same GET then omits the field the witness required.
    const here = import.meta.dirname;
    const source = readFileSync(join(here, "server.ts"), "utf8");
    assert.equal(source.split(listRunFields).length, 2, "listRuns destructuring is the one guard");
    assert.equal(source.split(getRunFields).length, 3, "getRun destructuring and body are the guard");
    const stripped = source
      .replaceAll(listRunFields, listRunFieldsWithoutSummary)
      .replaceAll(getRunFields, getRunFieldsWithoutSummary)
      .replaceAll("\n            summary,\n", "\n");
    assert.notEqual(stripped, source);
    assert.equal(stripped.includes("summary"), false, "summary still named after the strip");
    const unguardedPath = join(here, `server-no-summary-${process.pid}.ts`);
    writeFileSync(unguardedPath, stripped);
    try {
      const mod = (await import(pathToFileURL(unguardedPath).href + `?t=${Date.now()}`)) as {
        createApi: typeof createApi;
      };
      const [{ id }] = await rows(
        "insert into core.run (process_key, trigger, actor_type, status, summary) values ('sum.guard', 'cli', 'system', 'succeeded', $1::jsonb) returning id",
        [JSON.stringify({ candidates: 1 })],
      );
      const lone = createServer(mod.createApi({ db: drizzle(client) as unknown as Database, fingerprints, domains, token }));
      await new Promise<void>((r) => lone.listen(0, "127.0.0.1", r));
      const port = (lone.address() as AddressInfo).port;
      try {
        const res = await fetch(`http://127.0.0.1:${port}/v1/runs/${id}`, { headers: { authorization: `Bearer ${token}` } });
        const body = (await res.json()) as Record<string, unknown>;
        assert.equal(Object.keys(body).includes("summary"), false, "removing the destructuring still returned summary");
      } finally {
        await new Promise((r) => lone.close(r));
      }
    } finally {
      rmSync(unguardedPath, { force: true });
    }
  });

  it("lists runs by processKey, and refuses without it", async () => {
    assert.equal((await call("GET", "/v1/runs")).status, 400);
    const [{ id }] = await rows("insert into core.run (process_key, trigger, actor_type) values ('list.t', 'cli', 'system') returning id");
    const res = await call("GET", "/v1/runs?processKey=list.t");
    assert.equal(res.status, 200);
    const body = (await res.json()) as { runs: { id: string; processKey: string; summary: unknown }[] };
    assert.equal(body.runs.length, 1);
    const [first] = body.runs;
    assert.ok(first);
    assert.deepEqual([first.id, first.processKey], [id, "list.t"]);
    assert.equal(first.summary, null);
  });

  it("caps the list at 100 and keeps the rest in the table", async () => {
    for (let i = 0; i < 101; i++) {
      await rows("insert into core.run (process_key, trigger, actor_type) values ('list.cap', 'cli', 'system')");
    }
    const listed = (await (await call("GET", "/v1/runs?processKey=list.cap")).json()) as { runs: unknown[] };
    assert.equal(listed.runs.length, 100);
    assert.equal((await rows("select count(*)::int as n from core.run where process_key = 'list.cap'"))[0].n, 101);
  });
});

/** The catch on the request promise. Removing it leaves an unreadable URL unanswered. */
const urlGuard = `.catch((error: unknown) => {
      answered(500, { refused: "the operation failed; the run, if one was opened, says why" }, error instanceof Error ? error.message : "the request could not be read");
    })`;

function listen(handler: (req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) => void): Promise<{ server: Server; port: number }> {
  const server = createServer(handler);
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, port: (server.address() as AddressInfo).port })));
}

function raw(port: number, head: string, waitMs: number): Promise<string | null> {
  return new Promise((resolve) => {
    const socket = connect(port, "127.0.0.1");
    const chunks: Buffer[] = [];
    let settled = false;
    const finish = (value: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(value);
    };
    const timer = setTimeout(() => finish(chunks.length ? Buffer.concat(chunks).toString("utf8") : null), waitMs);
    socket.on("data", (d) => chunks.push(d));
    socket.on("end", () => finish(chunks.length ? Buffer.concat(chunks).toString("utf8") : null));
    socket.on("error", () => finish(chunks.length ? Buffer.concat(chunks).toString("utf8") : null));
    socket.end(head);
  });
}

function jsonBody(rawText: string): { refused: string; requestId: string } {
  const start = rawText.indexOf("{");
  const end = rawText.lastIndexOf("}");
  return JSON.parse(rawText.slice(start, end + 1)) as { refused: string; requestId: string };
}

function capturing(run: () => Promise<void>): Promise<string[]> {
  const lines: string[] = [];
  const previous = console.log;
  console.log = (...args: unknown[]) => {
    lines.push(args.map(String).join(" "));
  };
  return run().finally(() => {
    console.log = previous;
  }).then(() => lines);
}

const unreadable = (id: string) =>
  ["GET http://[ HTTP/1.1", "Host: 127.0.0.1", `Authorization: Bearer ${token}`, `x-vercel-id: ${id}`, "Connection: close", "", ""].join("\r\n");

describe("a refusal is one line, and the request is answered", () => {
  const deps = { db: {} as Database, fingerprints, domains, token };
  let server: Server;
  let port = 0;

  before(async () => {
    ({ server, port } = await listen(createApi(deps)));
  });

  after(async () => {
    await new Promise((r) => server.close(r));
    rmSync(join(import.meta.dirname, `server-uncaught-${process.pid}.ts`), { force: true });
  });

  it("a line carries the reason, and drops a connection string, a bearer, and an address", () => {
    const lines: string[] = [];
    const previous = console.log;
    console.log = (...args: unknown[]) => {
      lines.push(args.map(String).join(" "));
    };
    try {
      logRefusal(
        { method: "POST", url: "/v1/drafts?x=1", headers: {} } as import("node:http").IncomingMessage,
        500,
        `failed at postgresql://db.invalid/app with Bearer ${"t".repeat(40)} for ada@example.com`,
        "rid-1",
      );
    } finally {
      console.log = previous;
    }
    const line = lines[0] ?? "";
    assert.match(line, /^refusal POST \/v1\/drafts 500 /);
    assert.equal(line.includes("?x=1"), false, "the query is not the path");
    assert.equal(line.includes("postgresql://db.invalid"), false, line);
    assert.match(line, /postgresql:\/\/redacted/);
    assert.equal(line.includes("t".repeat(40)), false, line);
    assert.match(line, /Bearer redacted/);
    assert.equal(line.includes("ada@example.com"), false, line);
    assert.match(line, /\[redacted\]/);
    assert.ok(line.endsWith(" rid-1"), line);
  });

  it("distinguishes a missing header, a malformed one, and a token that does not match — in the line only", async () => {
    const wrong = `wrong-${"n".repeat(32)}`;
    const lines = await capturing(async () => {
      const absent = await fetch(`http://127.0.0.1:${port}/v1/health`);
      const malformed = await fetch(`http://127.0.0.1:${port}/v1/health`, { headers: { authorization: "Token abc", "x-vercel-id": "host-malformed" } });
      const mismatch = await fetch(`http://127.0.0.1:${port}/v1/health`, { headers: { authorization: `Bearer ${wrong}`, "x-vercel-id": "host-mismatch" } });
      const bodies: { refused: string; requestId: string }[] = [];
      for (const res of [absent, malformed, mismatch]) {
        assert.equal(res.status, 401);
        const body = (await res.json()) as { refused: string; requestId: string };
        bodies.push(body);
        assert.equal(body.refused, "the instance's token is required");
        assert.equal(body.refused.includes("bearer"), false, "the body does not say the header was well formed");
      }
      assert.equal(bodies[1]?.requestId, "host-malformed");
      assert.equal(bodies[2]?.requestId, "host-mismatch");
      assert.match(bodies[0]?.requestId ?? "", /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    });
    assert.equal(lines.length, 3, lines.join("\n"));
    assert.match(lines[0] ?? "", /refusal GET \/v1\/health 401 no authorization header /);
    assert.match(lines[1] ?? "", /refusal GET \/v1\/health 401 authorization header is not a bearer token host-malformed$/);
    assert.match(lines[2] ?? "", /refusal GET \/v1\/health 401 bearer token does not match host-mismatch$/);
    assert.equal(lines.some((l) => l.includes(wrong)), false, "the line carried the token");
  });

  it("uses the host's id when it is one line, and mints one when it is not", async () => {
    const spaced = await fetch(`http://127.0.0.1:${port}/v1/health`, { headers: { "x-vercel-id": "bad id" } });
    const body = (await spaced.json()) as { requestId: string };
    assert.notEqual(body.requestId, "bad id");
    assert.match(body.requestId, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });

  it("an unknown operation is a line whose id is the one in the body", async () => {
    const lines = await capturing(async () => {
      const res = await fetch(`http://127.0.0.1:${port}/v1/no-such`, { headers: { authorization: `Bearer ${token}`, "x-vercel-id": "host-404" } });
      assert.equal(res.status, 404);
      const body = (await res.json()) as { refused: string; requestId: string };
      assert.deepEqual(body, { refused: "no such operation", requestId: "host-404" });
    });
    assert.deepEqual(lines, ["refusal GET /v1/no-such 404 no such operation host-404"]);
  });

  it("a request whose URL cannot be parsed is answered, and the line carries the thrown message", async () => {
    const lines = await capturing(async () => {
      const rawText = await raw(port, unreadable("host-req-1"), 1000);
      assert.ok(rawText?.includes("HTTP/1.1 500"), rawText ?? "no response");
      const body = jsonBody(rawText ?? "");
      assert.equal(body.refused, "the operation failed; the run, if one was opened, says why");
      assert.equal(body.requestId, "host-req-1");
      assert.equal(JSON.stringify(body).includes("Invalid URL"), false, "the body keeps the generic sentence");
    });
    assert.equal(lines.length, 1, lines.join("\n"));
    assert.match(lines[0] ?? "", /^refusal GET \(unparsed\) 500 Invalid URL host-req-1$/);
    assert.equal(lines[0]?.includes("http://["), false, lines[0]);
  });

  it("without that catch, the same request is not answered", async () => {
    const source = readFileSync(join(import.meta.dirname, "server.ts"), "utf8");
    assert.equal(source.split(urlGuard).length, 2, "the catch that answers an unreadable URL is in one place");
    const unguarded = join(import.meta.dirname, `server-uncaught-${process.pid}.ts`);
    const runner = join(import.meta.dirname, `server-uncaught-run-${process.pid}.mts`);
    writeFileSync(unguarded, source.replace(urlGuard, ""));
    // A separate process: the rejection the catch used to take would fail this test, and the point is the request.
    writeFileSync(
      runner,
      `import { createServer } from "node:http";\nimport { createApi } from "./server-uncaught-${process.pid}.ts";\nconst server = createServer(createApi({ db: {}, fingerprints: {}, domains: [], token: ${JSON.stringify(token)} }));\nserver.listen(0, "127.0.0.1", () => { const a = server.address(); if (a && typeof a === "object") process.stdout.write(String(a.port) + "\\n"); });\n`,
    );
    const child = spawn(process.execPath, ["--import", "tsx", runner], { cwd: import.meta.dirname });
    try {
      const childPort = await new Promise<number>((resolve, reject) => {
        let buf = "";
        const timer = setTimeout(() => reject(new Error("the unguarded server did not listen")), 5000);
        child.stdout.on("data", (d) => {
          buf += d;
          const line = buf.split("\n")[0];
          if (line && Number(line) > 0) {
            clearTimeout(timer);
            resolve(Number(line));
          }
        });
        child.once("exit", (code) => {
          clearTimeout(timer);
          reject(new Error(`the unguarded server exited ${code} before listening`));
        });
      });
      const rawText = await raw(childPort, unreadable("host-req-2"), 400);
      assert.equal(rawText?.includes("HTTP/1.1") ?? false, false, rawText ?? "no response");
    } finally {
      child.kill();
      rmSync(unguarded, { force: true });
      rmSync(runner, { force: true });
    }
  });
});
