/**
 * api — the kernel over HTTP (decision 0040), on Node's own `http`.
 *
 * `openapi.json` is the contract; `routes` below is what serves it, and a
 * test holds the two equal. Three rules, before any route runs:
 *
 * - **The instance's token, or nothing.** A bearer token compared in constant
 *   time. It says the caller holds it — not who acts.
 * - **No person over a token.** An actor is attribution, declared by the
 *   caller (doctrine 5); any caller can declare any actor, so a request
 *   naming `human` is refused, and what only a person may do is not here.
 * - **No event in.** Inbound is pulled (0017); nothing here receives a push.
 *
 * The protected-resource document is the exception to the bearer. It is
 * served with no token, and only when the host named the four values. It is
 * not an operation of the contract, so it is not in `routes`: that table is
 * what the OpenAPI document and the tool table both copy. The path is the
 * audience's, computed when the surface is built.
 *
 * A refusal is one line: method, path, status, reason, and a request id.
 * The same id is in the body. The line carries the reason and nothing else —
 * not the token, not a key, not a person's data.
 */

import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

import { and, asc, desc, eq } from "drizzle-orm";

import { run } from "@werunfoundry/core/db/schema";
import type { DomainManifest } from "@werunfoundry/core/manifest/types";
import { NOT_REACHED, planErasure } from "@werunfoundry/core/runtime/erase";
import type { Fingerprinter } from "@werunfoundry/core/runtime/fingerprint";
import type { Database } from "@werunfoundry/core/runtime/run";
import { draft, draftState } from "@werunfoundry/acquisition/db/schema";
import { propose } from "@werunfoundry/acquisition/runtime/draft";
import { OPT_OUT_AFTER_ERASURE } from "@werunfoundry/relations/runtime/record";

import type { AttestationConfig } from "./attest.js";
import { resourceOf } from "./protected-resource.js";

export interface ApiDeps {
  db: Database;
  /** What the one reader recognises the register's entries with (0055): boot's. */
  fingerprints: Fingerprinter;
  /** The enabled domains, for what they declare — erasure, today. */
  domains: readonly DomainManifest[];
  token: string;
  /**
   * When the host names the four values, this surface publishes the
   * protected-resource document. The entry forwards them. It does not
   * decide (decision 0090).
   */
  attestation?: AttestationConfig;
}

type Reply = { status: number; body: unknown };
type Handler = (deps: ApiDeps, req: { params: Record<string, string>; query: URLSearchParams; body: unknown }) => Promise<Reply>;

export const MIN_TOKEN = 32;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BODY = 1_000_000;

class BadRequest extends Error {}

const object = (body: unknown): Record<string, unknown> => {
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw new BadRequest("the body is a JSON object");
  return body as Record<string, unknown>;
};
const uuid = (v: unknown, what: string) => {
  if (typeof v !== "string" || !UUID.test(v)) throw new BadRequest(`${what} is a uuid`);
  return v;
};
const text = (v: unknown, what: string) => {
  if (typeof v !== "string") throw new BadRequest(`${what} is a string`);
  return v;
};
const integer = (v: unknown, what: string, min: number) => {
  if (!Number.isInteger(v) || (v as number) < min) throw new BadRequest(`${what} is an integer, at least ${min}`);
  return v as number;
};

/** The actor as declared; a person is refused, because a token cannot say one acts. */
function actorOf(v: unknown): { type: "agent" | "system"; id?: string } | Reply {
  const a = object(v);
  if (a.type === "human") return { status: 403, body: { refused: "a person cannot act through this API: its token says who holds it, not who acts (decision 0040)" } };
  if (a.type !== "agent" && a.type !== "system") throw new BadRequest("actor.type is agent or system");
  if (a.id !== undefined && typeof a.id !== "string") throw new BadRequest("actor.id is a string");
  return { type: a.type, ...(typeof a.id === "string" ? { id: a.id } : {}) };
}

const draftView = (d: typeof draft.$inferSelect) => ({
  id: d.id,
  experimentId: d.experimentId,
  personId: d.personId,
  step: d.step,
  state: d.state,
  renderedSubject: d.renderedSubject,
  renderedBody: d.renderedBody,
  decidedBy: d.decidedBy,
});

export const routes: { method: string; path: string; handler: Handler }[] = [
  { method: "get", path: "/v1/health", handler: async () => ({ status: 200, body: { ok: true } }) },
  {
    method: "get",
    path: "/v1/runs",
    handler: async ({ db }, { query }) => {
      const processKey = query.get("processKey");
      if (!processKey) throw new BadRequest("processKey is required");
      const rows = await db
        .select()
        .from(run)
        .where(eq(run.processKey, processKey))
        .orderBy(desc(run.startedAt), desc(run.id))
        .limit(100);
      return {
        status: 200,
        body: {
          runs: rows.map(({ id, processKey: key, status, actorType, actorId, dryRun, startedAt, finishedAt, error, summary }) => ({
            id,
            processKey: key,
            status,
            actorType,
            actorId,
            dryRun,
            startedAt,
            finishedAt,
            error,
            summary,
          })),
        },
      };
    },
  },
  {
    method: "get",
    path: "/v1/runs/{id}",
    handler: async ({ db }, { params }) => {
      const [r] = await db.select().from(run).where(eq(run.id, uuid(params.id, "the run id")));
      if (!r) return { status: 404, body: { refused: "no such run" } };
      const { id, processKey, status, actorType, actorId, dryRun, startedAt, finishedAt, error, summary } = r;
      return { status: 200, body: { id, processKey, status, actorType, actorId, dryRun, startedAt, finishedAt, error, summary } };
    },
  },
  {
    method: "get",
    path: "/v1/drafts",
    handler: async ({ db }, { query }) => {
      const state = query.get("state");
      if (!state || !(draftState.enumValues as readonly string[]).includes(state)) throw new BadRequest(`state is one of ${draftState.enumValues.join(", ")}`);
      const rows = await db
        .select()
        .from(draft)
        .where(and(eq(draft.state, state as (typeof draftState.enumValues)[number])))
        .orderBy(asc(draft.createdAt))
        .limit(100);
      return { status: 200, body: { drafts: rows.map(draftView) } };
    },
  },
  {
    method: "post",
    path: "/v1/drafts",
    handler: async ({ db, fingerprints }, { body }) => {
      const b = object(body);
      const allowed = new Set(["experimentId", "personId", "step", "templateId", "renderedSubject", "renderedBody", "sender", "autonomyAfter", "reactiveWithinMinutes", "actor", "runId"]);
      for (const k of Object.keys(b)) if (!allowed.has(k)) throw new BadRequest(`${k} is not a field of this operation`);
      const actor = actorOf(b.actor);
      if ("status" in actor) return actor;
      const proposed = await propose(
        db,
        fingerprints,
        {
          experimentId: uuid(b.experimentId, "experimentId"),
          personId: uuid(b.personId, "personId"),
          step: integer(b.step, "step", 0),
          ...(b.templateId !== undefined ? { templateId: uuid(b.templateId, "templateId") } : {}),
          renderedBody: text(b.renderedBody, "renderedBody"),
          ...(b.renderedSubject !== undefined ? { renderedSubject: text(b.renderedSubject, "renderedSubject") } : {}),
          ...(b.sender !== undefined ? { sender: text(b.sender, "sender") } : {}),
        },
        { actor, ...(b.runId !== undefined ? { runId: uuid(b.runId, "runId") } : {}) },
        {
          autonomyAfter: integer(b.autonomyAfter, "autonomyAfter", 1),
          ...(b.reactiveWithinMinutes !== undefined ? { reactiveWithinMinutes: integer(b.reactiveWithinMinutes, "reactiveWithinMinutes", 1) } : {}),
        },
      );
      if (!proposed.ok) return { status: 422, body: { refused: proposed.refused } };
      return { status: 201, body: { outcome: proposed.outcome, draft: draftView(proposed.draft) } };
    },
  },
  {
    method: "get",
    path: "/v1/people/{id}/erasure",
    // What it does not reach goes with it: a plan silent about it would read as coverage (0049).
    handler: async ({ db, domains }, { params }) => ({
      status: 200,
      body: { steps: await planErasure(db, domains, uuid(params.id, "the person id")), notReached: [...NOT_REACHED, OPT_OUT_AFTER_ERASURE] },
    }),
  },
];

const compiled = routes.map((r) => ({
  ...r,
  pattern: new RegExp(`^${r.path.replace(/\{(\w+)\}/g, "(?<$1>[^/]+)")}$`),
}));

const digest = (s: string) => createHash("sha256").update(s).digest();

/** The three ways a bearer is not the instance's. The body stays one sentence; the log is what distinguishes them. */
export type TokenRefusal = "no authorization header" | "authorization header is not a bearer token" | "bearer token does not match";

/**
 * Absent, malformed, or not the instance's. Hashed before any of the three is
 * chosen, so the comparison takes the same time whatever arrived. A caller
 * who is not authenticated is not told which of the three it was.
 */
export function tokenRefusal(header: string | string[] | undefined, expected: Buffer): TokenRefusal | undefined {
  const single = typeof header === "string" ? header : "";
  const given = single.startsWith("Bearer ") ? single.slice("Bearer ".length) : "";
  const matches = timingSafeEqual(digest(given), expected);
  if (header === undefined) return "no authorization header";
  if (typeof header !== "string" || !single.startsWith("Bearer ") || given.length === 0) return "authorization header is not a bearer token";
  if (!matches) return "bearer token does not match";
  return undefined;
}

/**
 * The id a refusal carries. The host sets it on `x-vercel-id` when this
 * process sits behind one; otherwise we mint it. A value that would break
 * the line is not reused. The log and the body carry the same value.
 */
export function requestIdOf(req: IncomingMessage): string {
  const raw = req.headers["x-vercel-id"];
  const given = Array.isArray(raw) ? raw[0] : raw;
  if (typeof given === "string" && given.length > 0 && given.length <= 200 && !/\s/.test(given)) return given;
  return randomUUID();
}

/** One line. The reason is the refusal: a connection string, a bearer, or an address is not. */
export function logRefusal(req: IncomingMessage, status: number, reason: string, requestId: string): void {
  const method = (req.method ?? "GET").toUpperCase();
  let path = "(unparsed)";
  try {
    path = new URL(req.url ?? "/", "http://localhost").pathname;
  } catch {
    // The request that could not be parsed has no path. The reason says so.
  }
  const safe = reason
    .replace(/postgres(?:ql)?:\/\/\S+/gi, "postgresql://redacted")
    .replace(/\bBearer\s+\S+/g, "Bearer redacted")
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[redacted]")
    .replace(/[\r\n]+/g, " ")
    .slice(0, 300);
  console.log(`refusal ${method} ${path} ${status} ${safe} ${requestId}`);
}

function withRequestId(body: unknown, requestId: string): unknown {
  if (typeof body === "object" && body !== null && !Array.isArray(body)) return { ...body, requestId };
  return { refused: "refused", requestId };
}

function refusalReason(reply: Reply): string {
  const body = reply.body;
  if (typeof body === "object" && body !== null && "refused" in body && typeof body.refused === "string") return body.refused;
  return "refused";
}

/** The request handler. Refuses to exist without a token long enough to be one. */
export function createApi(deps: ApiDeps): (req: IncomingMessage, res: ServerResponse) => void {
  if (typeof deps.token !== "string" || deps.token.length < MIN_TOKEN) throw new Error(`the API needs the instance's token, at least ${MIN_TOKEN} characters`);
  const expected = digest(deps.token);
  // Computed from the audience. A dot in `/.well-known` is a literal, so the
  // pattern is escaped rather than copied from the `{id}` compiler above.
  const resource = resourceOf(deps.attestation);
  const table = resource
    ? [
        ...compiled,
        {
          method: "get",
          path: resource.pathname,
          pattern: new RegExp(`^${resource.pathname.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`),
          handler: async () => ({ status: 200, body: resource.document }),
        },
      ]
    : compiled;

  const send = (res: ServerResponse, reply: Reply) => {
    res.writeHead(reply.status, { "content-type": "application/json" });
    res.end(JSON.stringify(reply.body));
  };

  return (req, res) => {
    const requestId = requestIdOf(req);
    const answered = (status: number, body: unknown, reason: string) => {
      if (res.headersSent) return;
      if (status >= 400) {
        logRefusal(req, status, reason, requestId);
        send(res, { status, body: withRequestId(body, requestId) });
        return;
      }
      send(res, { status, body });
    };

    void (async () => {
      const url = new URL(req.url ?? "/", "http://localhost");
      const method = (req.method ?? "GET").toLowerCase();
      const route = table.find((r) => r.method === method && r.pattern.test(url.pathname));
      // The document is what a client with no token reads. Every other route
      // still requires the instance bearer, compared before the handler runs.
      if (resource && route?.path === resource.pathname) {
        const reply = await route.handler(deps, { params: {}, query: url.searchParams, body: undefined });
        return answered(reply.status, reply.body, "");
      }

      const why = tokenRefusal(req.headers.authorization, expected);
      if (why) return answered(401, { refused: "the instance's token is required" }, why);
      if (!route) return answered(404, { refused: "no such operation" }, "no such operation");

      let body: unknown;
      if (method === "post") {
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of req) {
          size += (chunk as Buffer).length;
          if (size > MAX_BODY) return answered(400, { refused: "the body is too large" }, "the body is too large");
          chunks.push(chunk as Buffer);
        }
        try {
          body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        } catch {
          return answered(400, { refused: "the body is not JSON" }, "the body is not JSON");
        }
      }
      try {
        const params = (route.pattern.exec(url.pathname)?.groups ?? {}) as Record<string, string>;
        const reply = await route.handler(deps, { params, query: url.searchParams, body });
        answered(reply.status, reply.body, reply.status >= 400 ? refusalReason(reply) : "");
      } catch (error) {
        if (error instanceof BadRequest) return answered(400, { refused: error.message }, error.message);
        answered(500, { refused: "the operation failed; the run, if one was opened, says why" }, error instanceof Error ? error.message : "the operation failed");
      }
    })().catch((error: unknown) => {
      answered(500, { refused: "the operation failed; the run, if one was opened, says why" }, error instanceof Error ? error.message : "the request could not be read");
    });
  };
}
