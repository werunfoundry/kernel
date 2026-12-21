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
import { exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";
import { Client } from "pg";

import { identityVocabulary } from "@werunfoundry/core/identity";
import { loadDomain } from "@werunfoundry/core/manifest/load";
import { fingerprinter, generateSecret } from "@werunfoundry/core/runtime/fingerprint";
import type { Database } from "@werunfoundry/core/runtime/run";

import type { AttestationConfig } from "./attest.js";
import { tools } from "./mcp.js";
import { createApi, logQuery, logRefusal, queryFailure, routes, SURFACE_ACT_PATHS } from "./server.js";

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
  paths: Record<string, Record<string, unknown> & { get?: { description?: string } }>;
  components: {
    schemas: {
      Run: { properties: Record<string, unknown>; required: string[] };
      Draft: { properties: Record<string, unknown>; required: string[]; description?: string };
      Enrolment: { properties: Record<string, unknown>; required: string[]; description?: string };
      Experiment: { properties: Record<string, unknown>; required: string[] };
      Template: { properties: Record<string, unknown>; required: string[] };
      ListKey: { properties: Record<string, unknown>; required: string[] };
    };
  };
};
/** The two destructurings that put `summary` on the wire (0091). */
const listRunFields =
  "{ id, processKey: key, status, actorType, actorId, actorLabel, dryRun, startedAt, finishedAt, error, summary }";
const getRunFields =
  "{ id, processKey, status, actorType, actorId, actorLabel, dryRun, startedAt, finishedAt, error, summary }";
const listRunFieldsWithoutSummary =
  "{ id, processKey: key, status, actorType, actorId, actorLabel, dryRun, startedAt, finishedAt, error }";
const getRunFieldsWithoutSummary =
  "{ id, processKey, status, actorType, actorId, actorLabel, dryRun, startedAt, finishedAt, error }";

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
  if (client) {
    await client.query(
      "truncate acquisition.working_set_member, acquisition.working_set, acquisition.sourcing_result, acquisition.draft, acquisition.enrolment, acquisition.template, relations.list_member, relations.list, relations.person, relations.company, core.experiment, core.run cascade",
    );
  }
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
const concrete = (path: string) =>
  path
    .replace(/\{id\}/g, "00000000-0000-4000-8000-000000000000")
    .replace(/\{slug\}/g, "e")
    .replace(/\{key\}/g, "k");

async function fixtures() {
  const [{ id: companyId }] = await rows("insert into relations.company (name, domain) values ('Example Co', 'example.com') returning id");
  const [{ id: personId }] = await rows(
    "insert into relations.person (email, full_name, title, company_id) values ('ada@example.com', 'Ada Example', 'Engineer', $1) returning id",
    [companyId],
  );
  const [{ id: experimentId }] = await rows("insert into core.experiment (slug, type, hypothesis_ref, status) values ('e', 'campaign', 'https://example.com/h', 'running') returning id");
  return { personId, experimentId, companyId };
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

  it("exposes every GET route as an MCP tool, and every surface act as a write", () => {
    const expected = [
      ...routes.filter((r) => r.method === "get").map((r) => `${r.method} ${r.path}`),
      ...[...SURFACE_ACT_PATHS].map((p) => `post ${p}`),
    ].sort();
    assert.deepEqual(tools.map((t) => `${t.method} ${t.path}`).sort(), expected);
  });

  it("documents the draft view, including the recipient and the withheld mark", () => {
    const draft = spec.components.schemas.Draft;
    for (const field of ["fullName", "title", "companyName", "withheld", "renderedSubject", "renderedBody"]) {
      assert.ok(field in draft.properties, field);
    }
    assert.match(draft.description ?? "", /Correction of the published list/);
    assert.match((spec.paths["/v1/drafts"]?.get as { description?: string })?.description ?? "", /Correction of this published route/);
    const source = readFileSync(join(import.meta.dirname, "server.ts"), "utf8");
    assert.match(source, /withheld: "the person opted out"/);
    assert.match(source, /fullName: person\.fullName/);
  });

  it("documents what enrolment and list reads keep off the wire", () => {
    const enrolment = spec.components.schemas.Enrolment.properties;
    for (const field of ["idempotencyKey", "wayOutLine", "wayOutLink", "wayOutWhy", "refusal", "suspensionReadBack", "suspensionAttestation", "fingerprint", "email"]) {
      assert.equal(field in enrolment, false, field);
    }
    assert.equal("query" in spec.components.schemas.ListKey.properties, false);
    assert.match((spec.paths["/v1/lists"]?.get as { description?: string })?.description ?? "", /No required parameter/);
    assert.match((spec.paths["/v1/lists"]?.get as { description?: string })?.description ?? "", /ceiling of 100/);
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

  it("refuses approve under the instance bearer alone, and writes nothing", async () => {
    const { personId, experimentId } = await fixtures();
    const proposed = await call("POST", "/v1/drafts", {
      body: { experimentId, personId, step: 1, renderedSubject: "Hi", renderedBody: "Hello", autonomyAfter: 5, actor: { type: "agent", id: "writer" } },
    });
    assert.equal(proposed.status, 201);
    const draftId = ((await proposed.json()) as { draft: { id: string } }).draft.id;
    const res = await call("POST", `/v1/drafts/${draftId}/approve`, {
      body: { renderedSubject: "Hi", renderedBody: "Hello", subjectKey: "ada@example.com" },
    });
    assert.equal(res.status, 403);
    assert.equal((await rows("select state from acquisition.draft where id = $1", [draftId]))[0].state, "awaiting_review");
    assert.equal((await rows("select count(*)::int as n from core.run where process_key = 'acquisition.draft.approve'"))[0].n, 0);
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

  it("returns what a run looked at, and withholds the person's keys", async () => {
    const [{ id }] = await rows("insert into core.run (process_key, trigger, actor_type, status) values ('acquisition.working_set.collect', 'cli', 'system', 'succeeded') returning id");
    await rows(
      `insert into acquisition.sourcing_result (run_id, pass, outcome, detail, person, company, subject, display)
       values ($1, 'person', 'off_target', 'its address is at elsewhere.example.net, not at open.example.com, the company targeted',
         $2::jsonb, $3::jsonb, 'person:abc', $4::jsonb)`,
      [
        id,
        JSON.stringify({ subject: "person", keys: [{ kind: "email", value: "ada@example.com" }, { kind: "social_profile_handle", network: "net_a", value: "ada-handle" }] }),
        JSON.stringify({ domain: "open.example.com", name: "Open Example" }),
        JSON.stringify({ fullName: "Ada Example", title: "Head of Sales" }),
      ],
    );
    const res = await call("GET", `/v1/runs/${id}/looked`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { looked: Record<string, unknown>[] };
    assert.deepEqual(body.looked, [
      {
        pass: "person",
        outcome: "off_target",
        detail: "its address is at elsewhere.example.net, not at open.example.com, the company targeted",
        fullName: "Ada Example",
        title: "Head of Sales",
        companyDomain: "open.example.com",
        companyName: "Open Example",
      },
    ]);
    const raw = JSON.stringify(body);
    assert.equal(raw.includes("ada@example.com"), false, "looked returned an address");
    assert.equal(raw.includes("ada-handle"), false, "looked returned a profile handle");
    assert.equal(raw.includes('"keys"'), false, "looked returned keys");
    assert.equal(raw.includes('"person":'), false, "looked returned the person object");
    assert.equal((await call("GET", "/v1/runs/00000000-0000-4000-8000-000000000000/looked")).status, 404);
  });

  it("returns a working-set member with what the completion concluded, and withholds the keys", async () => {
    const [{ id: findId }] = await rows("insert into core.run (process_key, trigger, actor_type, status) values ('acquisition.source', 'cli', 'system', 'succeeded') returning id");
    const [{ id: collectId }] = await rows("insert into core.run (process_key, trigger, actor_type, status) values ('acquisition.working_set.collect', 'cli', 'system', 'succeeded') returning id");
    const [{ id: foundId }] = await rows(
      `insert into acquisition.sourcing_result (run_id, pass, outcome, detail, person, company, subject, display)
       values ($1, 'person', 'found', 'found', $2::jsonb, $3::jsonb, 'person:abc', $4::jsonb) returning id`,
      [
        findId,
        JSON.stringify({ subject: "person", keys: [{ kind: "social_profile_handle", network: "net_a", value: "ada-handle" }] }),
        JSON.stringify({ domain: "open.example.com", name: "Open Example" }),
        JSON.stringify({ fullName: "Ada Example", title: "Head of Sales" }),
      ],
    );
    await rows(
      `insert into acquisition.sourcing_result (run_id, pass, outcome, detail, person, company, subject, display)
       values ($1, 'person', 'off_target', 'its address is at elsewhere.example.net, not at open.example.com, the company targeted',
         $2::jsonb, $3::jsonb, 'person:abc', $4::jsonb)`,
      [
        collectId,
        JSON.stringify({ subject: "person", keys: [{ kind: "email", value: "ada@example.com" }] }),
        JSON.stringify({ domain: "open.example.com", name: "Open Example" }),
        JSON.stringify({ fullName: "Ada Example", title: "Head of Sales" }),
      ],
    );
    const [{ id: setId }] = await rows("insert into acquisition.working_set (key, find_run_id, actor_type) values ('q3', $1, 'system') returning id", [findId]);
    await rows(
      "insert into acquisition.working_set_member (working_set_id, sourcing_result_id, status, completed_run_id, actor_type) values ($1, $2, 'included', $3, 'system')",
      [setId, foundId, collectId],
    );
    const res = await call("GET", "/v1/working-sets/q3/members");
    assert.equal(res.status, 200);
    const body = (await res.json()) as { members: Record<string, unknown>[] };
    assert.equal(body.members.length, 1);
    assert.equal(body.members[0]?.completionOutcome, "off_target");
    assert.equal(body.members[0]?.completionDetail, "its address is at elsewhere.example.net, not at open.example.com, the company targeted");
    assert.equal(body.members[0]?.personId, null);
    const raw = JSON.stringify(body);
    assert.equal(raw.includes("ada@example.com"), false, "members returned an address");
    assert.equal(raw.includes("ada-handle"), false, "members returned a profile handle");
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

  it("lists a draft with the recipient, and withholds the body when the person opted out", async () => {
    const { personId, experimentId, companyId } = await fixtures();
    await call("POST", "/v1/drafts", { body: { experimentId, personId, step: 1, renderedSubject: "Hi", renderedBody: "Hello Ada", autonomyAfter: 5, actor: { type: "agent" } } });
    const open = (await (await call("GET", `/v1/drafts?state=awaiting_review`)).json()) as {
      drafts: { fullName: string; title: string; companyName: string; renderedBody: string; withheld?: string }[];
    };
    assert.equal(open.drafts.length, 1);
    assert.deepEqual([open.drafts[0]!.fullName, open.drafts[0]!.title, open.drafts[0]!.companyName], ["Ada Example", "Engineer", "Example Co"]);
    assert.equal(open.drafts[0]!.renderedBody, "Hello Ada");
    assert.equal(open.drafts[0]!.withheld, undefined);

    await client.query("update relations.person set opted_out_at = now() where id = $1", [personId]);
    const closed = (await (await call("GET", `/v1/drafts?state=awaiting_review`)).json()) as {
      drafts: { fullName: string; renderedBody?: string; renderedSubject?: string; withheld?: string }[];
    };
    assert.equal(closed.drafts[0]!.fullName, "Ada Example");
    assert.equal(closed.drafts[0]!.withheld, "the person opted out");
    assert.equal("renderedBody" in closed.drafts[0]!, false);
    assert.equal("renderedSubject" in closed.drafts[0]!, false);

    const byExperiment = (await (await call("GET", `/v1/experiments/${experimentId}/drafts`)).json()) as {
      drafts: { withheld?: string; renderedBody?: string }[];
    };
    assert.equal(byExperiment.drafts[0]!.withheld, "the person opted out");
    assert.equal("renderedBody" in byExperiment.drafts[0]!, false);
    void companyId;
  });

  it("reads experiments, templates, lists and enrolments", async () => {
    const { personId, experimentId, companyId } = await fixtures();
    await rows("insert into acquisition.template (experiment_id, variant, step, channel, subject, body, delay_days) values ($1, 'a', 1, 'email', 'Hi', 'Body', 3)", [experimentId]);
    const listed = (await (await call("GET", "/v1/experiments?status=running")).json()) as { experiments: { slug: string; lane: string; type: string }[] };
    assert.equal(listed.experiments.length, 1);
    assert.deepEqual([listed.experiments[0]!.slug, listed.experiments[0]!.type], ["e", "campaign"]);
    assert.equal((await call("GET", "/v1/experiments?status=killed")).status, 200);
    assert.equal(((await (await call("GET", "/v1/experiments?status=killed")).json()) as { experiments: unknown[] }).experiments.length, 0);
    assert.equal((await call("GET", "/v1/experiments")).status, 400);

    const byId = (await (await call("GET", `/v1/experiments/${experimentId}`)).json()) as { id: string; slug: string };
    assert.deepEqual([byId.id, byId.slug], [experimentId, "e"]);
    const bySlug = (await (await call("GET", "/v1/experiments/slug/e")).json()) as { id: string };
    assert.equal(bySlug.id, experimentId);
    assert.equal((await call("GET", "/v1/experiments/slug/missing")).status, 404);

    const templates = (await (await call("GET", `/v1/experiments/${experimentId}/templates`)).json()) as {
      templates: { id: string; variant: string; step: number; channel: string; subject: string; delayDays: number }[];
    };
    assert.deepEqual(
      [templates.templates[0]!.variant, templates.templates[0]!.step, templates.templates[0]!.channel, templates.templates[0]!.subject, templates.templates[0]!.delayDays],
      ["a", 1, "email", "Hi", 3],
    );
    assert.equal((await call("GET", "/v1/experiments/00000000-0000-4000-8000-000000000099/templates")).status, 404);

    const [{ id: runId }] = await rows("insert into core.run (process_key, trigger, actor_type) values ('list.make', 'cli', 'system') returning id");
    await rows("insert into relations.list (key, description, query, actor_type, run_id) values ('prospects', 'a list', '{}'::jsonb, 'system', $1)", [runId]);
    await rows("insert into relations.list_member (list_id, person_id) select id, $1 from relations.list where key = 'prospects'", [personId]);
    await rows("update relations.list set sealed_at = now() where key = 'prospects'");
    await rows(
      "insert into acquisition.enrolment (person_id, company_id, sequence_key, channel, idempotency_key, state, provider, actor_type) values ($1, $2, 'welcome', 'email', 'key-ada', 'enrolled', 'memory', 'system')",
      [personId, companyId],
    );

    const lists = (await (await call("GET", "/v1/lists")).json()) as { lists: { key: string; description: string }[] };
    assert.deepEqual(lists.lists.map((l) => l.key), ["prospects"]);
    assert.equal("query" in (lists.lists[0] as object), false);

    const members = (await (await call("GET", "/v1/lists/prospects/members")).json()) as {
      members: { personId: string; fullName: string; title: string; companyName: string }[];
    };
    assert.deepEqual([members.members[0]!.fullName, members.members[0]!.title, members.members[0]!.companyName], ["Ada Example", "Engineer", "Example Co"]);
    assert.equal("email" in (members.members[0] as object), false);

    const personEnrolments = (await (await call("GET", `/v1/people/${personId}/enrolments`)).json()) as {
      enrolments: { sequenceKey: string; state: string; idempotencyKey?: string }[];
    };
    assert.equal(personEnrolments.enrolments[0]!.sequenceKey, "welcome");
    assert.equal("idempotencyKey" in personEnrolments.enrolments[0]!, false);

    const listEnrolments = (await (await call("GET", "/v1/lists/prospects/enrolments")).json()) as { enrolments: { id: string }[] };
    assert.equal(listEnrolments.enrolments.length, 1);
    assert.equal((await call("GET", "/v1/lists/missing/members")).status, 404);
    assert.equal((await call("GET", `/v1/people/00000000-0000-4000-8000-000000000099/enrolments`)).status, 404);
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

describe("a query that falls is not a refusal", () => {
  it("reads the driver's code and message from the cause, not the SQL", () => {
    const cause = Object.assign(new Error('column "failure_reason" does not exist'), { code: "42703" });
    const wrapped = Object.assign(new Error('Failed query: select "failure_reason" from "acquisition"."draft"\nparams: awaiting_review,100'), { cause });
    assert.deepEqual(queryFailure(wrapped), { code: "42703", message: 'column "failure_reason" does not exist' });
  });

  it("logs query with the code and message, and keeps Failed query off the line", () => {
    const lines: string[] = [];
    const previous = console.log;
    console.log = (...args: unknown[]) => {
      lines.push(args.map(String).join(" "));
    };
    try {
      logQuery(
        { method: "GET", url: "/v1/drafts?state=awaiting_review", headers: {} } as import("node:http").IncomingMessage,
        500,
        '42703 column "failure_reason" does not exist',
        "host-query-1",
      );
    } finally {
      console.log = previous;
    }
    assert.deepEqual(lines, ['query GET /v1/drafts 500 42703 column "failure_reason" does not exist host-query-1']);
    assert.equal(lines[0]?.startsWith("refusal"), false);
    assert.equal(lines[0]?.includes("Failed query"), false);
  });

  it("without reading the cause, the line would carry the SQL", () => {
    const source = readFileSync(join(import.meta.dirname, "server.ts"), "utf8");
    assert.match(source, /export function queryFailure/);
    // The handler catch logs through queryFailure. The outer catch is for an
    // unreadable request, not a falling query, and still uses answered.
    assert.match(source, /const \{ code, message \} = queryFailure\(error\);\s*logQuery\(req, 500, `\$\{code\} \$\{message\}`, requestId\);/s);
  });
});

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

describe("an attested approve (0093–0095)", { skip: base ? false : "TEST_DATABASE_URL is not set" }, () => {
  const SCOPE = "act.approve";
  const audience = "http://resource.example/mcp";
  let issuer: Server;
  let api: Server;
  let apiOrigin = "";
  let jwk: JWK;
  let privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];
  let attestation: AttestationConfig;

  before(async () => {
    if (!base) return;
    const pair = await generateKeyPair("RS256");
    privateKey = pair.privateKey;
    jwk = { ...(await exportJWK(pair.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
    issuer = createServer((req, res) => {
      const url = req.url ?? "";
      if (url.startsWith("/.well-known/openid-configuration")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ id_token_signing_alg_values_supported: ["RS256"] }));
        return;
      }
      if (url.startsWith("/jwks")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ keys: [jwk] }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((r) => issuer.listen(0, "127.0.0.1", r));
    const issuerOrigin = `http://127.0.0.1:${(issuer.address() as AddressInfo).port}`;
    attestation = { issuer: issuerOrigin, jwks: `${issuerOrigin}/jwks`, audience, scopes: [SCOPE] };
    api = createServer(createApi({ db: drizzle(client) as unknown as Database, fingerprints, domains, token, attestation }));
    await new Promise<void>((r) => api.listen(0, "127.0.0.1", r));
    apiOrigin = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
  });

  after(async () => {
    await new Promise((r) => (api ? api.close(r) : r(undefined)));
    await new Promise((r) => (issuer ? issuer.close(r) : r(undefined)));
  });

  const sign = (claims: Record<string, unknown> = {}) =>
    new SignJWT({ scope: SCOPE, aud: audience, sub: "ada.example", ...claims })
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setIssuer(attestation.issuer)
      .setAudience(audience)
      .setExpirationTime("1h")
      .sign(privateKey);

  const attested = (path: string, body: unknown, auth: string) =>
    fetch(`${apiOrigin}${path}`, {
      method: "POST",
      headers: { authorization: `Bearer ${auth}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  it("approves under a verified attestation, opens a surface run, and refuses a mismatched key", async () => {
    const { personId, experimentId } = await fixtures();
    const proposed = await call("POST", "/v1/drafts", {
      body: { experimentId, personId, step: 1, renderedSubject: "Hi", renderedBody: "Hello Ada", autonomyAfter: 5, actor: { type: "agent", id: "writer" } },
    });
    assert.equal(proposed.status, 201);
    const draftId = ((await proposed.json()) as { draft: { id: string; renderedSubject: string; renderedBody: string } }).draft.id;
    const jwt = await sign();

    const wrong = await attested(`/v1/drafts/${draftId}/approve`, { renderedSubject: "Hi", renderedBody: "Hello Ada", subjectKey: "other@example.com" }, jwt);
    assert.equal(wrong.status, 422);
    assert.equal((await rows("select state from acquisition.draft where id = $1", [draftId]))[0].state, "awaiting_review");

    const ok = await attested(`/v1/drafts/${draftId}/approve`, { renderedSubject: "Hi", renderedBody: "Hello Ada", subjectKey: "ada@example.com" }, jwt);
    assert.equal(ok.status, 200, await ok.clone().text());
    const body = (await ok.json()) as { runId: string; draft: { state: string; decidedBy: string } };
    assert.equal(body.draft.state, "approved");
    assert.equal(body.draft.decidedBy, "ada.example");
    const [run] = await rows("select trigger, actor_type, actor_id, status from core.run where id = $1", [body.runId]);
    assert.deepEqual(run, { trigger: "surface", actor_type: "human", actor_id: "ada.example", status: "succeeded" });
  });

  it("refuses a token with no identity", async () => {
    const { personId, experimentId } = await fixtures();
    const proposed = await call("POST", "/v1/drafts", {
      body: { experimentId, personId, step: 1, renderedSubject: "Hi", renderedBody: "Hello", autonomyAfter: 5, actor: { type: "agent" } },
    });
    const draftId = ((await proposed.json()) as { draft: { id: string } }).draft.id;
    const noSub = await new SignJWT({ scope: SCOPE, aud: audience })
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setIssuer(attestation.issuer)
      .setAudience(audience)
      .setExpirationTime("1h")
      .sign(privateKey);
    const res = await attested(`/v1/drafts/${draftId}/approve`, { renderedSubject: "Hi", renderedBody: "Hello", subjectKey: "ada@example.com" }, noSub);
    assert.equal(res.status, 401);
    assert.equal((await rows("select state from acquisition.draft where id = $1", [draftId]))[0].state, "awaiting_review");
  });

  it("refuses a surface spend, an enrolment that names only the list, a key on enrol, and a drop without a reason (0098)", async () => {
    const jwt = await sign();
    const spend = await attested("/v1/source", { maxAge: 60, maxPeople: 1, live: true }, jwt);
    assert.equal(spend.status, 422);
    assert.equal(((await spend.json()) as { refused: string }).refused, "a surface does not spend: the instance names no completeCeiling");
    assert.equal((await rows("select count(*)::int as n from core.run where process_key like 'acquisition.source%'"))[0].n, 0);

    const listOnly = await attested(
      "/v1/enrol",
      { sequence: "welcome", channel: "email", maxAge: 60, list: "the-list", experiment: "00000000-0000-4000-8000-000000000001", live: true, solicited: true },
      jwt,
    );
    assert.equal(listOnly.status, 422);
    assert.equal(((await listOnly.json()) as { refused: string }).refused, "an enrolment from a surface names the drafts it sends");

    const withKey = await attested(
      "/v1/enrol",
      {
        sequence: "welcome",
        channel: "email",
        maxAge: 60,
        list: "the-list",
        experiment: "00000000-0000-4000-8000-000000000001",
        live: true,
        draftIds: ["00000000-0000-4000-8000-000000000002"],
        subjectKey: "ada@example.com",
        solicited: true,
      },
      jwt,
    );
    assert.equal(withKey.status, 400);
    assert.match(((await withKey.json()) as { refused: string }).refused, /subjectKey is not a field/);

    const { personId, experimentId } = await fixtures();
    const proposed = await call("POST", "/v1/drafts", {
      body: { experimentId, personId, step: 1, renderedSubject: "Hi", renderedBody: "Hello Ada", autonomyAfter: 5, actor: { type: "agent", id: "writer" } },
    });
    const draftId = ((await proposed.json()) as { draft: { id: string } }).draft.id;
    const noReason = await attested(`/v1/drafts/${draftId}/drop`, { subjectKey: "ada@example.com", reason: "  " }, jwt);
    assert.equal(noReason.status, 400);
    assert.match(((await noReason.json()) as { refused: string }).refused, /a drop says why/);
    assert.equal((await rows("select state from acquisition.draft where id = $1", [draftId]))[0].state, "awaiting_review");
  });

  it("refuses source and enrol without a registry, and a list from a file (0098)", async () => {
    // This surface has attestation and no registry: the spend and enrol
    // routes refuse before anything is called.
    const jwt = await sign();
    const source = await attested("/v1/source", { maxAge: 60, maxPeople: 1 }, jwt);
    assert.equal(source.status, 422);
    assert.equal(((await source.json()) as { refused: string }).refused, "this surface has no registry; nothing was called");

    const enrol = await attested(
      "/v1/enrol",
      {
        sequence: "welcome",
        channel: "email",
        maxAge: 60,
        list: "the-list",
        experiment: "00000000-0000-4000-8000-000000000001",
        draftIds: ["00000000-0000-4000-8000-000000000002"],
        live: true,
        solicited: true,
      },
      jwt,
    );
    assert.equal(enrol.status, 422);
    assert.equal(((await enrol.json()) as { refused: string }).refused, "this surface has no registry; nothing was called");

    const fromFile = await attested("/v1/lists", { key: "hand", fromFile: "people.csv" }, jwt);
    assert.equal(fromFile.status, 400);
    assert.match(((await fromFile.json()) as { refused: string }).refused, /from a run's result, never from a live query/);
  });
});
