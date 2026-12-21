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
 *   naming `human` is refused, and what only a person may do is not here —
 *   except an attested act (0093, 0098): the attestation says who, and
 *   `actorId` is that identity.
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
 *
 * A query that falls is not a refusal. Its line is `query`, and it carries
 * the driver's code and message — the column, the SQLSTATE — never the SQL.
 */

import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

import { and, asc, desc, eq, inArray, or, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { draft, draftState, enrolment, template } from "@werunfoundry/acquisition/db/schema";
import { approveAsPerson } from "@werunfoundry/acquisition/runtime/approve";
import { drop, propose } from "@werunfoundry/acquisition/runtime/draft";
import { enrol } from "@werunfoundry/acquisition/runtime/enrol";
import { constituteSelection, existingList, selectFromRun } from "@werunfoundry/acquisition/runtime/list";
import { draftFromList } from "@werunfoundry/acquisition/runtime/send";
import { abandonOrphanRun, adoptWorkingSetJob, collectWorkingSet, submitWorkingSet } from "@werunfoundry/acquisition/runtime/complete";
import { completeWorkingSet, lookedOf, source } from "@werunfoundry/acquisition/runtime/source";
import { applyPredicate, constituteFromWorkingSet, listWorkingSets, membersOf, Refused, setAside } from "@werunfoundry/acquisition/runtime/working-set";
import { experiment, experimentStatus, run } from "@werunfoundry/core/db/schema";
import type { IdentityVocabulary } from "@werunfoundry/core/identity";
import type { DomainManifest, SurfaceAllowance } from "@werunfoundry/core/manifest/types";
import { NOT_REACHED, planErasure } from "@werunfoundry/core/runtime/erase";
import type { Fingerprinter } from "@werunfoundry/core/runtime/fingerprint";
import type { Registry } from "@werunfoundry/core/runtime/resolve";
import { openRun, type Database } from "@werunfoundry/core/runtime/run";
import { company, list, listMember, person } from "@werunfoundry/relations/db/schema";
import { OPT_OUT_AFTER_ERASURE } from "@werunfoundry/relations/runtime/record";

/** A member's own company row, distinct from the person's employer. */
const memberCompany = alias(company, "member_company");
/** The person's employer, when the member is a person. */
const personCompany = alias(company, "person_company");

import type { AttestationConfig, VerifiedClaims } from "./attest.js";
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
   * protected-resource document, and verifies an attestation for a person's
   * act (0093, 0098). The entry forwards them. It does not decide (0090).
   */
  attestation?: AttestationConfig;
  /**
   * Bound adapters and identity vocabulary (0098). Sourcing and enrolment
   * need them. Absent, those routes refuse without calling the provider.
   */
  registry?: Registry;
  identity?: IdentityVocabulary;
  /**
   * What the instance's manifest allows a surface beyond 0098 (0100): a
   * ceiling on what one completion may pay for. Absent, a surface spends
   * nothing. The entry forwards it; no request can set or raise it.
   */
  surface?: SurfaceAllowance;
  /**
   * How many people a sourcing rehearsal looks up at each company, as the
   * instance named it. Absent, the run takes the page the people source
   * declared. A request may still name `perCompany`.
   */
  peoplePerCompany?: number;
}

type Reply = { status: number; body: unknown };
type Handler = (
  deps: ApiDeps,
  req: { params: Record<string, string>; query: URLSearchParams; body: unknown; attestation?: VerifiedClaims },
) => Promise<Reply>;

/** Approve (0093). Kept as a named constant; surface acts include it (0098). */
export const APPROVE_PATH = "/v1/drafts/{id}/approve";
export const DROP_PATH = "/v1/drafts/{id}/drop";
export const SOURCE_PATH = "/v1/source";
export const CONSTITUTE_PATH = "/v1/lists";
export const DRAFT_FROM_LIST_PATH = "/v1/drafts/from-list";
export const ENROL_PATH = "/v1/enrol";
export const SET_ASIDE_PATH = "/v1/working-sets/{key}/set-aside";
export const PREDICATE_PATH = "/v1/working-sets/{key}/predicate";
export const COMPLETE_PATH = "/v1/working-sets/{key}/complete";
export const SUBMIT_PATH = "/v1/working-sets/{key}/submit";
export const COLLECT_PATH = "/v1/working-sets/{key}/collect";
export const ADOPT_PATH = "/v1/working-sets/{key}/adopt";
export const ABANDON_PATH = "/v1/runs/{id}/abandon";
export const CONSTITUTE_FROM_SET_PATH = "/v1/working-sets/{key}/constitute";

/** Every POST a person may start on this surface under attestation (0093, 0098, 0100). */
export const SURFACE_ACT_PATHS = new Set([
  APPROVE_PATH,
  DROP_PATH,
  SOURCE_PATH,
  CONSTITUTE_PATH,
  DRAFT_FROM_LIST_PATH,
  ENROL_PATH,
  SET_ASIDE_PATH,
  PREDICATE_PATH,
  COMPLETE_PATH,
  SUBMIT_PATH,
  COLLECT_PATH,
  ADOPT_PATH,
  ABANDON_PATH,
  CONSTITUTE_FROM_SET_PATH,
]);

export const isSurfaceActRoute = (method: string, path: string) =>
  method.toLowerCase() === "post" && SURFACE_ACT_PATHS.has(path);

/** @deprecated Prefer isSurfaceActRoute. Approve remains one of the surface acts. */
export const isApproveRoute = (method: string, path: string) => method.toLowerCase() === "post" && path === APPROVE_PATH;

const PERSON_REFUSED = "a person cannot act through this API: its token says who holds it, not who acts (decision 0040)";
const NO_REGISTRY = "this surface has no registry; nothing was called";
const NO_SPEND = "a surface does not spend: the instance names no completeCeiling";

export const MIN_TOKEN = 32;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BODY = 1_000_000;

export class BadRequest extends Error {}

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

type DraftRow = {
  id: string;
  experimentId: string;
  personId: string;
  step: number;
  state: (typeof draftState.enumValues)[number];
  renderedSubject: string | null;
  renderedBody: string | null;
  decidedBy: string | null;
  fullName: string | null;
  title: string | null;
  companyName: string | null;
  optedOutAt: Date | null;
};

/**
 * A draft as the surface shows it. The recipient's name, title and company
 * are on every line. The rendered subject and body are withheld when the
 * person has opted out — a correction of the published list route, not a
 * side effect of a new one.
 */
const draftView = (d: DraftRow) => {
  const base = {
    id: d.id,
    experimentId: d.experimentId,
    personId: d.personId,
    step: d.step,
    state: d.state,
    fullName: d.fullName,
    title: d.title,
    companyName: d.companyName,
    decidedBy: d.decidedBy,
  };
  if (d.optedOutAt) return { ...base, withheld: "the person opted out" as const };
  return { ...base, renderedSubject: d.renderedSubject, renderedBody: d.renderedBody };
};

const draftSelect = {
  id: draft.id,
  experimentId: draft.experimentId,
  personId: draft.personId,
  step: draft.step,
  state: draft.state,
  renderedSubject: draft.renderedSubject,
  renderedBody: draft.renderedBody,
  decidedBy: draft.decidedBy,
  fullName: person.fullName,
  title: person.title,
  companyName: personCompany.name,
  optedOutAt: person.optedOutAt,
};

async function draftsOf(db: Database, where: SQL | undefined) {
  const q = db
    .select(draftSelect)
    .from(draft)
    .innerJoin(person, eq(draft.personId, person.id))
    .leftJoin(personCompany, eq(person.companyId, personCompany.id))
    .$dynamic();
  return (where ? q.where(where) : q).orderBy(asc(draft.createdAt), asc(draft.id)).limit(100);
}

const experimentView = (e: { id: string; slug: string; status: string; lane: string; type: string }) => ({
  id: e.id,
  slug: e.slug,
  status: e.status,
  lane: e.lane,
  type: e.type,
});

const enrolmentView = (e: {
  id: string;
  personId: string | null;
  companyId: string | null;
  sequenceKey: string;
  channel: string;
  state: string;
  enrolledAt: Date | null;
}) => ({
  id: e.id,
  personId: e.personId,
  companyId: e.companyId,
  sequenceKey: e.sequenceKey,
  channel: e.channel,
  state: e.state,
  enrolledAt: e.enrolledAt,
});

const enrolmentSelect = {
  id: enrolment.id,
  personId: enrolment.personId,
  companyId: enrolment.companyId,
  sequenceKey: enrolment.sequenceKey,
  channel: enrolment.channel,
  state: enrolment.state,
  enrolledAt: enrolment.enrolledAt,
};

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
          runs: rows.map(({ id, processKey: key, status, actorType, actorId, actorLabel, dryRun, startedAt, finishedAt, error, summary }) => ({
            id,
            processKey: key,
            status,
            actorType,
            actorId,
            actorLabel,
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
      const { id, processKey, status, actorType, actorId, actorLabel, dryRun, startedAt, finishedAt, error, summary } = r;
      return { status: 200, body: { id, processKey, status, actorType, actorId, actorLabel, dryRun, startedAt, finishedAt, error, summary } };
    },
  },
  {
    method: "get",
    path: "/v1/runs/{id}/looked",
    handler: async ({ db }, { params }) => {
      const looked = await lookedOf(db, uuid(params.id, "the run id"));
      if (!looked) return { status: 404, body: { refused: "no such run" } };
      return { status: 200, body: { looked } };
    },
  },
  {
    method: "get",
    path: "/v1/experiments",
    handler: async ({ db }, { query }) => {
      const status = query.get("status");
      if (!status || !(experimentStatus.enumValues as readonly string[]).includes(status)) {
        throw new BadRequest(`status is one of ${experimentStatus.enumValues.join(", ")}`);
      }
      const rows = await db
        .select({ id: experiment.id, slug: experiment.slug, status: experiment.status, lane: experiment.lane, type: experiment.type })
        .from(experiment)
        .where(eq(experiment.status, status as (typeof experimentStatus.enumValues)[number]))
        .orderBy(asc(experiment.slug), asc(experiment.id))
        .limit(100);
      return { status: 200, body: { experiments: rows.map(experimentView) } };
    },
  },
  {
    method: "get",
    path: "/v1/experiments/{id}",
    handler: async ({ db }, { params }) => {
      const [row] = await db
        .select({ id: experiment.id, slug: experiment.slug, status: experiment.status, lane: experiment.lane, type: experiment.type })
        .from(experiment)
        .where(eq(experiment.id, uuid(params.id, "the experiment id")));
      if (!row) return { status: 404, body: { refused: "no such experiment" } };
      return { status: 200, body: experimentView(row) };
    },
  },
  {
    method: "get",
    path: "/v1/experiments/slug/{slug}",
    handler: async ({ db }, { params }) => {
      const slug = params.slug;
      if (!slug) throw new BadRequest("slug is required");
      const [row] = await db
        .select({ id: experiment.id, slug: experiment.slug, status: experiment.status, lane: experiment.lane, type: experiment.type })
        .from(experiment)
        .where(eq(experiment.slug, slug));
      if (!row) return { status: 404, body: { refused: "no such experiment" } };
      return { status: 200, body: experimentView(row) };
    },
  },
  {
    method: "get",
    path: "/v1/experiments/{id}/templates",
    handler: async ({ db }, { params }) => {
      const experimentId = uuid(params.id, "the experiment id");
      const [exp] = await db.select({ id: experiment.id }).from(experiment).where(eq(experiment.id, experimentId));
      if (!exp) return { status: 404, body: { refused: "no such experiment" } };
      const rows = await db
        .select({
          id: template.id,
          variant: template.variant,
          step: template.step,
          channel: template.channel,
          subject: template.subject,
          delayDays: template.delayDays,
        })
        .from(template)
        .where(eq(template.experimentId, experimentId))
        .orderBy(asc(template.variant), asc(template.step), asc(template.id))
        .limit(100);
      return { status: 200, body: { templates: rows } };
    },
  },
  {
    method: "get",
    path: "/v1/experiments/{id}/drafts",
    handler: async ({ db }, { params, query }) => {
      const experimentId = uuid(params.id, "the experiment id");
      const [exp] = await db.select({ id: experiment.id }).from(experiment).where(eq(experiment.id, experimentId));
      if (!exp) return { status: 404, body: { refused: "no such experiment" } };
      const state = query.get("state");
      if (state !== null && state !== "" && !(draftState.enumValues as readonly string[]).includes(state)) {
        throw new BadRequest(`state is one of ${draftState.enumValues.join(", ")}`);
      }
      const where =
        state && (draftState.enumValues as readonly string[]).includes(state)
          ? and(eq(draft.experimentId, experimentId), eq(draft.state, state as (typeof draftState.enumValues)[number]))
          : eq(draft.experimentId, experimentId);
      const rows = await draftsOf(db, where);
      return { status: 200, body: { drafts: rows.map(draftView) } };
    },
  },
  {
    method: "get",
    path: "/v1/lists",
    handler: async ({ db }) => {
      const rows = await db
        .select({ key: list.key, description: list.description, sealedAt: list.sealedAt })
        .from(list)
        .orderBy(asc(list.key))
        .limit(100);
      return { status: 200, body: { lists: rows } };
    },
  },
  {
    method: "get",
    path: "/v1/lists/{key}/members",
    handler: async ({ db }, { params }) => {
      const key = params.key;
      if (!key) throw new BadRequest("key is required");
      const [row] = await db.select({ id: list.id }).from(list).where(eq(list.key, key));
      if (!row) return { status: 404, body: { refused: "no such list" } };
      const members = await db
        .select({
          id: listMember.id,
          personId: listMember.personId,
          companyId: listMember.companyId,
          fullName: person.fullName,
          title: person.title,
          personCompanyName: personCompany.name,
          memberCompanyName: memberCompany.name,
        })
        .from(listMember)
        .leftJoin(person, eq(listMember.personId, person.id))
        .leftJoin(personCompany, eq(person.companyId, personCompany.id))
        .leftJoin(memberCompany, eq(listMember.companyId, memberCompany.id))
        .where(eq(listMember.listId, row.id))
        .orderBy(asc(listMember.id))
        .limit(100);
      return {
        status: 200,
        body: {
          members: members.map((m) =>
            m.personId
              ? { personId: m.personId, fullName: m.fullName, title: m.title, companyName: m.personCompanyName }
              : { companyId: m.companyId, companyName: m.memberCompanyName },
          ),
        },
      };
    },
  },
  {
    method: "get",
    path: "/v1/lists/{key}/enrolments",
    handler: async ({ db }, { params }) => {
      const key = params.key;
      if (!key) throw new BadRequest("key is required");
      const [row] = await db.select({ id: list.id }).from(list).where(eq(list.key, key));
      if (!row) return { status: 404, body: { refused: "no such list" } };
      const members = await db
        .select({ personId: listMember.personId, companyId: listMember.companyId })
        .from(listMember)
        .where(eq(listMember.listId, row.id));
      const personIds = members.map((m) => m.personId).filter((id): id is string => id !== null);
      const companyIds = members.map((m) => m.companyId).filter((id): id is string => id !== null);
      if (personIds.length === 0 && companyIds.length === 0) return { status: 200, body: { enrolments: [] } };
      const clauses: SQL[] = [];
      if (personIds.length > 0) clauses.push(inArray(enrolment.personId, personIds));
      if (companyIds.length > 0) clauses.push(inArray(enrolment.companyId, companyIds));
      const rows = await db
        .select(enrolmentSelect)
        .from(enrolment)
        .where(clauses.length === 1 ? clauses[0]! : or(...clauses))
        .orderBy(asc(enrolment.id))
        .limit(100);
      return { status: 200, body: { enrolments: rows.map(enrolmentView) } };
    },
  },
  {
    method: "get",
    path: "/v1/working-sets",
    handler: async ({ db }) => ({ status: 200, body: { workingSets: await listWorkingSets(db) } }),
  },
  {
    method: "get",
    path: "/v1/working-sets/{key}/members",
    handler: async ({ db }, { params }) => {
      const key = params.key;
      if (!key) throw new BadRequest("key is required");
      const members = await membersOf(db, key);
      if (!members) return { status: 404, body: { refused: "no such working set" } };
      return { status: 200, body: { members } };
    },
  },
  {
    method: "get",
    path: "/v1/drafts",
    handler: async ({ db }, { query }) => {
      const state = query.get("state");
      if (!state || !(draftState.enumValues as readonly string[]).includes(state)) throw new BadRequest(`state is one of ${draftState.enumValues.join(", ")}`);
      const rows = await draftsOf(db, eq(draft.state, state as (typeof draftState.enumValues)[number]));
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
      const [row] = await draftsOf(db, eq(draft.id, proposed.draft.id));
      return { status: 201, body: { outcome: proposed.outcome, draft: draftView(row!) } };
    },
  },
  {
    method: "post",
    path: APPROVE_PATH,
    /**
     * An attested approval (0093–0095). The attestation says who; the
     * statement names the text and the subject's key. The instance bearer
     * alone never reaches this handler.
     */
    handler: async ({ db }, { params, body, attestation: claims }) => {
      if (!claims) {
        return {
          status: 403,
          body: { refused: "a person cannot act through this API: its token says who holds it, not who acts (decision 0040)" },
        };
      }
      const b = object(body);
      const allowed = new Set(["renderedSubject", "renderedBody", "subjectKey"]);
      for (const k of Object.keys(b)) if (!allowed.has(k)) throw new BadRequest(`${k} is not a field of this operation`);
      if (!("renderedSubject" in b) || !("renderedBody" in b) || !("subjectKey" in b)) {
        throw new BadRequest("renderedSubject, renderedBody and subjectKey are required");
      }
      if (b.renderedSubject !== null && typeof b.renderedSubject !== "string") throw new BadRequest("renderedSubject is a string or null");
      if (typeof b.renderedBody !== "string") throw new BadRequest("renderedBody is a string");
      if (typeof b.subjectKey !== "string" || b.subjectKey.trim() === "") throw new BadRequest("subjectKey is a string");

      const draftId = uuid(params.id, "the draft id");
      const [row] = await db
        .select({ email: person.email, externalId: person.externalId })
        .from(draft)
        .innerJoin(person, eq(person.id, draft.personId))
        .where(eq(draft.id, draftId));
      if (!row) return { status: 404, body: { refused: "no such draft" } };
      // The same label awaitingReview shows: email ?? externalId (0095).
      const label = row.email ?? row.externalId;
      if (!label || b.subjectKey.trim() !== label) {
        return { status: 422, body: { refused: "the statement's subject key does not match" } };
      }

      const { runId, decided } = await approveAsPerson(db, {
        draftId,
        by: claims.sub,
        trigger: "surface",
        renderedSubject: b.renderedSubject,
        renderedBody: b.renderedBody,
        ...(claims.email ? { actorLabel: claims.email } : {}),
      });
      if (!decided.ok) return { status: 422, body: { refused: decided.refused, runId } };
      const [approved] = await draftsOf(db, eq(draft.id, draftId));
      return { status: 200, body: { runId, draft: draftView(approved!) } };
    },
  },
  {
    method: "post",
    path: DROP_PATH,
    /** Drop one draft before it is queued (0098). Attestation; reason; subject's key. */
    handler: async ({ db }, { params, body, attestation: claims }) => {
      if (!claims) return { status: 403, body: { refused: PERSON_REFUSED } };
      const b = object(body);
      const allowed = new Set(["reason", "subjectKey"]);
      for (const k of Object.keys(b)) if (!allowed.has(k)) throw new BadRequest(`${k} is not a field of this operation`);
      if (typeof b.reason !== "string" || b.reason.trim() === "") throw new BadRequest("a drop says why");
      if (typeof b.subjectKey !== "string" || b.subjectKey.trim() === "") throw new BadRequest("subjectKey is a string");

      const draftId = uuid(params.id, "the draft id");
      const [row] = await db
        .select({ email: person.email, externalId: person.externalId })
        .from(draft)
        .innerJoin(person, eq(person.id, draft.personId))
        .where(eq(draft.id, draftId));
      if (!row) return { status: 404, body: { refused: "no such draft" } };
      const label = row.email ?? row.externalId;
      if (!label || b.subjectKey.trim() !== label) {
        return { status: 422, body: { refused: "the statement's subject key does not match" } };
      }

      const by = claims.sub;
      const open = await openRun(db, {
        processKey: "acquisition.draft.drop",
        trigger: "surface",
        actor: { type: "human", id: by },
        ...(claims.email ? { actorLabel: claims.email } : {}),
        dryRun: false,
      });
      try {
        const decided = await drop(db, draftId, { by, reason: b.reason.trim() }, { actor: { type: "human", id: by }, runId: open.id });
        await open.finish(decided.ok ? { status: "succeeded" } : { status: "failed", error: decided.refused.slice(0, 500) });
        if (!decided.ok) return { status: 422, body: { refused: decided.refused, runId: open.id } };
        const [dropped] = await draftsOf(db, eq(draft.id, draftId));
        return { status: 200, body: { runId: open.id, draft: draftView(dropped!) } };
      } catch (error) {
        await open.finish({ status: "failed", error: (error as Error).message.slice(0, 500) }).catch(() => {});
        throw error;
      }
    },
  },
  {
    method: "post",
    path: SOURCE_PATH,
    /** Rehearsal only (0098). A surface does not spend. */
    handler: async ({ db, fingerprints, registry, identity, peoplePerCompany }, { body, attestation: claims }) => {
      if (!claims) return { status: 403, body: { refused: PERSON_REFUSED } };
      const b = object(body);
      const allowed = new Set(["maxAge", "maxPeople", "want", "perCompany", "limit", "live"]);
      for (const k of Object.keys(b)) if (!allowed.has(k)) throw new BadRequest(`${k} is not a field of this operation`);
      // The spend refusal is the surface's, before any adapter is needed (0098).
      if (b.live === true) return { status: 422, body: { refused: NO_SPEND } };
      if (!registry || !identity) return { status: 422, body: { refused: NO_REGISTRY } };
      const maxAge = integer(b.maxAge, "maxAge", 1);
      const maxPeople = integer(b.maxPeople, "maxPeople", 1);
      const want = Array.isArray(b.want) ? b.want.map((w, i) => text(w, `want[${i}]`)) : ["email"];
      if (want.length === 0) throw new BadRequest("want names at least one key kind");
      const report = await source(
        { db, registry, identity, fingerprints },
        {
          maxPeople,
          want,
          protectedMaxAgeMinutes: maxAge,
          dryRun: true,
          trigger: "surface",
          actor: { type: "human", id: claims.sub },
          ...(claims.email ? { actorLabel: claims.email } : {}),
          ...(b.limit !== undefined ? { query: { limit: integer(b.limit, "limit", 1) } } : {}),
          ...(b.perCompany !== undefined
            ? { peoplePerCompany: integer(b.perCompany, "perCompany", 1) }
            : typeof peoplePerCompany === "number"
              ? { peoplePerCompany }
              : {}),
        },
      );
      return {
        status: 200,
        body: {
          runId: report.runId,
          dryRun: report.dryRun,
          status: report.status,
          ...(report.stoppedBy ? { stoppedBy: report.stoppedBy } : {}),
          kept: report.looked.filter((l) => l.pass === "person" && (l.outcome === "kept" || l.outcome === "simulated")).length,
          spent: report.spent,
          ...(report.rehearsal ? { rehearsal: report.rehearsal } : {}),
        },
      };
    },
  },
  {
    method: "post",
    path: CONSTITUTE_PATH,
    /** Constitute and seal a list from a sourcing run (0098, 0092). */
    handler: async ({ db }, { body, attestation: claims }) => {
      if (!claims) return { status: 403, body: { refused: PERSON_REFUSED } };
      const b = object(body);
      if ("fromFile" in b) throw new BadRequest("a list is made from a run's result, never from a live query");
      const allowed = new Set(["key", "fromRun", "description"]);
      for (const k of Object.keys(b)) if (!allowed.has(k)) throw new BadRequest(`${k} is not a field of this operation`);
      const key = text(b.key, "key").trim();
      if (!key) throw new BadRequest("key is a string");
      const fromRun = uuid(b.fromRun, "fromRun");
      if (await existingList(db, key)) {
        return { status: 422, body: { refused: `a list ${key} already exists` } };
      }
      let selection;
      try {
        selection = await selectFromRun(db, fromRun);
      } catch (error) {
        return { status: 422, body: { refused: (error as Error).message } };
      }
      const r = await constituteSelection(db, {
        key,
        ...(typeof b.description === "string" ? { description: b.description } : {}),
        selection,
        by: claims.sub,
        trigger: "surface",
        ...(claims.email ? { actorLabel: claims.email } : {}),
      });
      return { status: 201, body: { runId: r.runId, key, members: r.members, constituted: r.constituted } };
    },
  },
  {
    method: "post",
    path: SET_ASIDE_PATH,
    /** Set members of a working set aside, with a reason in words (0100). */
    handler: async ({ db }, { params, body, attestation: claims }) => {
      if (!claims) return { status: 403, body: { refused: PERSON_REFUSED } };
      const b = object(body);
      const allowed = new Set(["memberIds", "reason"]);
      for (const k of Object.keys(b)) if (!allowed.has(k)) throw new BadRequest(`${k} is not a field of this operation`);
      if (!Array.isArray(b.memberIds)) throw new BadRequest("memberIds is an array of uuids");
      const memberIds = b.memberIds.map((id, i) => uuid(id, `memberIds[${i}]`));
      const r = await setAside(db, { key: params.key ?? "", memberIds, reason: b.reason, by: claims.sub, trigger: "surface" });
      return { status: 200, body: r };
    },
  },
  {
    method: "post",
    path: PREDICATE_PATH,
    /** Apply a closed predicate to a working set: who does not meet it is set aside, with why (0100). */
    handler: async ({ db }, { params, body, attestation: claims }) => {
      if (!claims) return { status: 403, body: { refused: PERSON_REFUSED } };
      const b = object(body);
      for (const k of Object.keys(b)) if (k !== "predicate") throw new BadRequest(`${k} is not a field of this operation`);
      const r = await applyPredicate(db, { key: params.key ?? "", predicate: b.predicate, by: claims.sub, trigger: "surface" });
      return { status: 200, body: r };
    },
  },
  {
    method: "post",
    path: COMPLETE_PATH,
    /** Completing submits, then collects (0101). This path refuses. */
    handler: async ({ db, fingerprints, registry, identity }, { params, body, attestation: claims }) => {
      if (!claims) return { status: 403, body: { refused: PERSON_REFUSED } };
      const b = object(body);
      const allowed = new Set(["maxAge", "want", "live"]);
      for (const k of Object.keys(b)) if (!allowed.has(k)) throw new BadRequest(`${k} is not a field of this operation`);
      if (!registry || !identity) return { status: 422, body: { refused: NO_REGISTRY } };
      await completeWorkingSet(
        { db, registry, identity, fingerprints },
        {
          key: params.key ?? "",
          maxPeople: 1,
          want: ["email"],
          protectedMaxAgeMinutes: 1,
          dryRun: true,
          trigger: "surface",
          actor: { type: "human", id: claims.sub },
        },
      );
      return { status: 422, body: { refused: "completing submits, then collects (0101): submit the set, then collect it" } };
    },
  },
  {
    method: "post",
    path: SUBMIT_PATH,
    /**
     * Submit a working set's members still to ask (0101). Live only within
     * the ceiling the instance's manifest names. Returns how many remain.
     */
    handler: async ({ db, fingerprints, registry, identity, surface }, { params, body, attestation: claims }) => {
      if (!claims) return { status: 403, body: { refused: PERSON_REFUSED } };
      const b = object(body);
      const allowed = new Set(["maxAge", "want", "live"]);
      for (const k of Object.keys(b)) if (!allowed.has(k)) throw new BadRequest(`${k} is not a field of this operation`);
      const ceiling = surface?.completeCeiling;
      if (b.live === true && ceiling === undefined) return { status: 422, body: { refused: NO_SPEND } };
      if (!registry || !identity) return { status: 422, body: { refused: NO_REGISTRY } };
      const maxAge = integer(b.maxAge, "maxAge", 1);
      const want = Array.isArray(b.want) ? b.want.map((w, i) => text(w, `want[${i}]`)) : ["email"];
      if (want.length === 0) throw new BadRequest("want names at least one key kind");
      const report = await submitWorkingSet(
        { db, registry, identity, fingerprints },
        {
          key: params.key ?? "",
          maxPeople: ceiling ?? Number.MAX_SAFE_INTEGER,
          want,
          protectedMaxAgeMinutes: maxAge,
          dryRun: b.live !== true,
          trigger: "surface",
          actor: { type: "human", id: claims.sub },
          ...(claims.email ? { actorLabel: claims.email } : {}),
        },
      );
      return {
        status: 200,
        body: {
          runId: report.runId,
          dryRun: report.dryRun,
          status: report.status,
          ...(report.stoppedBy ? { stoppedBy: report.stoppedBy } : {}),
          kept: report.looked.filter((l) => l.pass === "person" && (l.outcome === "kept" || l.outcome === "simulated")).length,
          ...(report.workingSet ? { workingSet: report.workingSet } : {}),
          ...(report.spent.length ? { spent: report.spent } : {}),
        },
      };
    },
  },
  {
    method: "post",
    path: COLLECT_PATH,
    /** Collect a working set's recorded jobs (0101). Spends nothing. */
    handler: async ({ db, fingerprints, registry, identity }, { params, body, attestation: claims }) => {
      if (!claims) return { status: 403, body: { refused: PERSON_REFUSED } };
      const b = object(body);
      const allowed = new Set(["maxAge", "want", "live"]);
      for (const k of Object.keys(b)) if (!allowed.has(k)) throw new BadRequest(`${k} is not a field of this operation`);
      if (!registry || !identity) return { status: 422, body: { refused: NO_REGISTRY } };
      const maxAge = integer(b.maxAge, "maxAge", 1);
      const want = Array.isArray(b.want) ? b.want.map((w, i) => text(w, `want[${i}]`)) : ["email"];
      if (want.length === 0) throw new BadRequest("want names at least one key kind");
      const report = await collectWorkingSet(
        { db, registry, identity, fingerprints },
        {
          key: params.key ?? "",
          maxPeople: Number.MAX_SAFE_INTEGER,
          want,
          protectedMaxAgeMinutes: maxAge,
          dryRun: b.live !== true,
          trigger: "surface",
          actor: { type: "human", id: claims.sub },
          ...(claims.email ? { actorLabel: claims.email } : {}),
        },
      );
      return {
        status: 200,
        body: {
          runId: report.runId,
          dryRun: report.dryRun,
          status: report.status,
          ...(report.stoppedBy ? { stoppedBy: report.stoppedBy } : {}),
          kept: report.looked.filter((l) => l.pass === "person" && (l.outcome === "kept" || l.outcome === "simulated")).length,
          spent: report.spent,
          ...(report.workingSet ? { workingSet: report.workingSet } : {}),
        },
      };
    },
  },
  {
    method: "post",
    path: ADOPT_PATH,
    /** A person gives a job id for one member (0101). Collect then reads it. */
    handler: async ({ db }, { params, body, attestation: claims }) => {
      if (!claims) return { status: 403, body: { refused: PERSON_REFUSED } };
      const b = object(body);
      const allowed = new Set(["memberId", "jobId"]);
      for (const k of Object.keys(b)) if (!allowed.has(k)) throw new BadRequest(`${k} is not a field of this operation`);
      const r = await adoptWorkingSetJob(
        { db },
        {
          key: params.key ?? "",
          memberId: uuid(b.memberId, "memberId"),
          jobId: text(b.jobId, "jobId"),
          trigger: "surface",
          actor: { type: "human", id: claims.sub },
        },
      );
      return { status: 200, body: r };
    },
  },
  {
    method: "post",
    path: ABANDON_PATH,
    /** Close a run the host left running (0101). Not cancelled: nobody stopped the work. */
    handler: async ({ db }, { params, body, attestation: claims }) => {
      if (!claims) return { status: 403, body: { refused: PERSON_REFUSED } };
      const b = object(body);
      for (const k of Object.keys(b)) if (k !== "reason") throw new BadRequest(`${k} is not a field of this operation`);
      await abandonOrphanRun(db, { runId: uuid(params.id, "id"), reason: text(b.reason, "reason"), actor: { type: "human", id: claims.sub } });
      return { status: 200, body: { runId: params.id, status: "abandoned" } };
    },
  },
  {
    method: "post",
    path: CONSTITUTE_FROM_SET_PATH,
    /** Constitute and seal a list from a working set's included, recorded, unsealed members (0100, 0037). */
    handler: async ({ db }, { params, body, attestation: claims }) => {
      if (!claims) return { status: 403, body: { refused: PERSON_REFUSED } };
      const b = object(body);
      const allowed = new Set(["list", "description"]);
      for (const k of Object.keys(b)) if (!allowed.has(k)) throw new BadRequest(`${k} is not a field of this operation`);
      const listKey = text(b.list, "list").trim();
      if (!listKey) throw new BadRequest("list is a string");
      const r = await constituteFromWorkingSet(db, {
        key: params.key ?? "",
        listKey,
        ...(typeof b.description === "string" ? { description: b.description } : {}),
        by: claims.sub,
        trigger: "surface",
      });
      return { status: 201, body: { runId: r.runId, list: listKey, members: r.members } };
    },
  },
  {
    method: "post",
    path: DRAFT_FROM_LIST_PATH,
    /** Draft from a sealed list (0098). Live permitted: drafts stay inside. */
    handler: async ({ db, fingerprints }, { body, attestation: claims }) => {
      if (!claims) return { status: 403, body: { refused: PERSON_REFUSED } };
      const b = object(body);
      const allowed = new Set(["list", "experiment", "template", "autonomyAfter", "live"]);
      for (const k of Object.keys(b)) if (!allowed.has(k)) throw new BadRequest(`${k} is not a field of this operation`);
      const listKey = text(b.list, "list").trim();
      const experimentId = uuid(b.experiment, "experiment");
      const templateId = uuid(b.template, "template");
      const autonomyAfter = integer(b.autonomyAfter, "autonomyAfter", 1);
      const compose = (
        _person: { personId: string; email?: string; fullName?: string },
        t: { channel: string; step: number; subject?: string; body: string },
      ) => ({ ...(t.subject ? { subject: t.subject } : {}), body: t.body });
      let report;
      try {
        report = await draftFromList(db, fingerprints, {
          listKey,
          experimentId,
          templateId,
          compose,
          gate: { autonomyAfter },
          dryRun: b.live !== true,
          trigger: "surface",
          actor: { type: "human", id: claims.sub },
          ...(claims.email ? { actorLabel: claims.email } : {}),
        });
      } catch (error) {
        const message = (error as Error).message;
        if (/not sealed|no list|no template/i.test(message)) return { status: 422, body: { refused: message } };
        throw error;
      }
      return {
        status: 200,
        body: {
          runId: report.runId,
          dryRun: report.dryRun,
          status: report.status,
          drafted: report.drafted,
          skipped: report.skipped,
        },
      };
    },
  },
  {
    method: "post",
    path: ENROL_PATH,
    /**
     * Enrol from a sealed list (0098). Rehearsal may name the list. Live
     * names the draft ids it sends. No subject's key on this operation.
     */
    handler: async ({ db, fingerprints, registry, identity }, { body, attestation: claims }) => {
      if (!claims) return { status: 403, body: { refused: PERSON_REFUSED } };
      const b = object(body);
      const allowed = new Set([
        "sequence",
        "channel",
        "maxAge",
        "list",
        "experiment",
        "live",
        "draftIds",
        "solicited",
        "capMax",
        "capDays",
        "reactiveWithin",
        "senders",
      ]);
      for (const k of Object.keys(b)) if (!allowed.has(k)) throw new BadRequest(`${k} is not a field of this operation`);
      if ("subjectKey" in b) throw new BadRequest("subjectKey is not a field of this operation");
      const live = b.live === true;
      let draftIds: string[] | undefined;
      // Naming the drafts is the surface's bound, before any adapter (0098).
      if (live) {
        if (!Array.isArray(b.draftIds) || b.draftIds.length === 0) {
          return { status: 422, body: { refused: "an enrolment from a surface names the drafts it sends" } };
        }
        draftIds = b.draftIds.map((id, i) => uuid(id, `draftIds[${i}]`));
      } else if (b.draftIds !== undefined) {
        if (!Array.isArray(b.draftIds)) throw new BadRequest("draftIds is an array of uuids");
        draftIds = b.draftIds.map((id, i) => uuid(id, `draftIds[${i}]`));
      }
      if (!registry || !identity) return { status: 422, body: { refused: NO_REGISTRY } };
      const sequenceKey = text(b.sequence, "sequence");
      const channel = text(b.channel, "channel");
      const maxAge = integer(b.maxAge, "maxAge", 1);
      const listKey = text(b.list, "list").trim();
      const experimentId = uuid(b.experiment, "experiment");
      const unsolicited = b.solicited !== true;
      if (unsolicited && (b.capMax === undefined || b.capDays === undefined)) {
        throw new BadRequest("an unsolicited enrolment needs capMax and capDays");
      }
      const report = await enrol(
        { db, registry, identity, fingerprints },
        {
          sequenceKey,
          channel,
          protectedMaxAgeMinutes: maxAge,
          dryRun: !live,
          trigger: "surface",
          actor: { type: "human", id: claims.sub },
          ...(claims.email ? { actorLabel: claims.email } : {}),
          fromList: {
            listKey,
            experimentId,
            unsolicited,
            ...(unsolicited ? { cap: { max: integer(b.capMax, "capMax", 1), withinDays: integer(b.capDays, "capDays", 1) } } : {}),
            ...(Number(b.reactiveWithin) > 0 ? { reactiveWithinMinutes: integer(b.reactiveWithin, "reactiveWithin", 1) } : {}),
            ...(draftIds ? { draftIds } : {}),
          },
          ...(Array.isArray(b.senders) && b.senders.length
            ? { senders: b.senders.map((s, i) => ({ externalId: text(s, `senders[${i}]`) })) }
            : {}),
        },
      );
      return {
        status: 200,
        body: {
          runId: report.runId,
          dryRun: report.dryRun,
          status: report.status,
          ...(report.stoppedBy ? { stoppedBy: report.stoppedBy } : {}),
          enrolled: report.enrolled.length,
          skipped: report.skipped.length,
        },
      };
    },
  },
  {
    method: "get",
    path: "/v1/people/{id}/enrolments",
    handler: async ({ db }, { params }) => {
      const personId = uuid(params.id, "the person id");
      const [exists] = await db.select({ id: person.id }).from(person).where(eq(person.id, personId));
      if (!exists) return { status: 404, body: { refused: "no such person" } };
      const rows = await db
        .select(enrolmentSelect)
        .from(enrolment)
        .where(eq(enrolment.personId, personId))
        .orderBy(asc(enrolment.id))
        .limit(100);
      return { status: 200, body: { enrolments: rows.map(enrolmentView) } };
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

function redact(reason: string): string {
  return reason
    .replace(/postgres(?:ql)?:\/\/\S+/gi, "postgresql://redacted")
    .replace(/\bBearer\s+\S+/g, "Bearer redacted")
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[redacted]")
    .replace(/[\r\n]+/g, " ")
    .slice(0, 300);
}

function pathOf(req: IncomingMessage): string {
  try {
    return new URL(req.url ?? "/", "http://localhost").pathname;
  } catch {
    return "(unparsed)";
  }
}

/** One line. The reason is the refusal: a connection string, a bearer, or an address is not. */
export function logRefusal(req: IncomingMessage, status: number, reason: string, requestId: string): void {
  const method = (req.method ?? "GET").toUpperCase();
  console.log(`refusal ${method} ${pathOf(req)} ${status} ${redact(reason)} ${requestId}`);
}

/**
 * The driver's code and message, walked through `.cause`. The wrapper's SQL
 * is not the reason. `detail` is not read: a unique violation's detail carries
 * the value.
 */
export function queryFailure(error: unknown): { code: string; message: string } {
  let code = "";
  let message = "";
  for (let cur: unknown = error; cur && typeof cur === "object"; cur = (cur as { cause?: unknown }).cause) {
    const e = cur as { code?: unknown; message?: unknown };
    if (typeof e.code === "string" && e.code.length > 0) code = e.code;
    if (typeof e.message === "string" && e.message.length > 0) message = e.message;
  }
  if (!message) message = error instanceof Error ? error.message : "the operation failed";
  if (!code) code = "unknown";
  return { code, message };
}

/** One line for a query that fell. Not a refusal: the prefix is `query`. */
export function logQuery(req: IncomingMessage, status: number, reason: string, requestId: string): void {
  const method = (req.method ?? "GET").toUpperCase();
  console.log(`query ${method} ${pathOf(req)} ${status} ${redact(reason)} ${requestId}`);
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

  // Loaded on the first approve that needs it. Absent the four values, jose is not.
  let attestation: Promise<(token: string) => Promise<VerifiedClaims>> | undefined;
  const verifyPresented = (token: string) => {
    const config = deps.attestation;
    if (!config) return undefined;
    attestation ??= import("./attest.js").then((mod) => mod.createAttestation(config));
    return attestation.then((verify) => verify(token));
  };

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
      // still requires the instance bearer, compared before the handler runs —
      // except a surface act, which needs a verified attestation (0093, 0098).
      if (resource && route?.path === resource.pathname) {
        const reply = await route.handler(deps, { params: {}, query: url.searchParams, body: undefined });
        return answered(reply.status, reply.body, "");
      }

      if (!route) {
        const why = tokenRefusal(req.headers.authorization, expected);
        if (why) return answered(401, { refused: "the instance's token is required" }, why);
        return answered(404, { refused: "no such operation" }, "no such operation");
      }

      let claims: VerifiedClaims | undefined;
      if (isSurfaceActRoute(route.method, route.path)) {
        const header = req.headers.authorization;
        const presented = typeof header === "string" && header.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
        // The instance bearer alone does not write human (0093, 0098).
        if (!tokenRefusal(header, expected)) {
          return answered(403, { refused: PERSON_REFUSED }, "instance token alone does not write a person");
        }
        if (!deps.attestation || presented.split(".").length !== 3) {
          return answered(401, { refused: "the instance's token is required" }, "an attested act needs a verified attestation");
        }
        try {
          claims = await verifyPresented(presented);
        } catch (error) {
          return answered(401, { refused: "the instance's token is required" }, error instanceof Error ? error.message : "the attestation was refused");
        }
        if (!claims) return answered(401, { refused: "the instance's token is required" }, "an attested act needs a verified attestation");
      } else {
        const why = tokenRefusal(req.headers.authorization, expected);
        if (why) return answered(401, { refused: "the instance's token is required" }, why);
      }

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
        const reply = await route.handler(deps, { params, query: url.searchParams, body, ...(claims ? { attestation: claims } : {}) });
        answered(reply.status, reply.body, reply.status >= 400 ? refusalReason(reply) : "");
      } catch (error) {
        if (error instanceof BadRequest) return answered(400, { refused: error.message }, error.message);
        if (error instanceof Refused) return answered(422, { refused: error.message }, error.message);
        if (res.headersSent) return;
        const { code, message } = queryFailure(error);
        logQuery(req, 500, `${code} ${message}`, requestId);
        send(res, {
          status: 500,
          body: withRequestId({ refused: "the operation failed; the run, if one was opened, says why" }, requestId),
        });
      }
    })().catch((error: unknown) => {
      answered(500, { refused: "the operation failed; the run, if one was opened, says why" }, error instanceof Error ? error.message : "the request could not be read");
    });
  };
}
