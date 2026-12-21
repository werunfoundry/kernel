/**
 * mcp — the kernel's surface over Streamable HTTP (stateless).
 *
 * The tool table sits beside `routes`. A tool names a route; the test holds
 * them equal for the reads and for the acts a surface may start, and refuses
 * any other write. The instance's token is compared here, as `createApi`
 * does: a shared bearer, not an identity (decision 0090). A person's act
 * needs a verified attestation (0093, 0098); the instance bearer alone does
 * not write a person.
 */

import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

import { draftState } from "@werunfoundry/acquisition/db/schema";
import { Refused } from "@werunfoundry/acquisition/runtime/working-set";
import { experimentStatus } from "@werunfoundry/core/db/schema";
import type { DomainManifest, SurfaceAllowance } from "@werunfoundry/core/manifest/types";
import type { Fingerprinter } from "@werunfoundry/core/runtime/fingerprint";
import type { Database } from "@werunfoundry/core/runtime/run";

import type { AttestationConfig, VerifiedClaims } from "./attest.js";
import { resourceOf } from "./protected-resource.js";
import type { IdentityVocabulary } from "@werunfoundry/core/identity";
import type { Registry } from "@werunfoundry/core/runtime/resolve";

import {
  ABANDON_PATH,
  ADOPT_PATH,
  APPROVE_PATH,
  COLLECT_PATH,
  COMPLETE_PATH,
  CONSTITUTE_FROM_SET_PATH,
  CONSTITUTE_PATH,
  DRAFT_FROM_LIST_PATH,
  DROP_PATH,
  ENROL_PATH,
  PREDICATE_PATH,
  SET_ASIDE_PATH,
  SOURCE_PATH,
  SUBMIT_PATH,
  SURFACE_ACT_PATHS,
  BadRequest,
  logQuery,
  logRefusal,
  MIN_TOKEN,
  queryFailure,
  requestIdOf,
  routes,
  tokenRefusal,
  type ApiDeps,
} from "./server.js";

export type McpDeps = {
  db: Database;
  fingerprints: Fingerprinter;
  domains: readonly DomainManifest[];
  token: string;
  /**
   * When the host names the four values, this surface verifies a presented
   * token itself. The entry does not (decision 0090). A verified token opens
   * the reads. A person's act needs that verification: the instance bearer
   * alone does not write a person (0093, 0098).
   */
  attestation?: AttestationConfig;
  registry?: Registry;
  identity?: IdentityVocabulary;
  /** The manifest's ceiling on what a surface may complete (0100); absent, it spends nothing. */
  surface?: SurfaceAllowance;
  /** How many people a sourcing rehearsal looks up at each company, as the instance named it. */
  peoplePerCompany?: number;
};

const SURFACE_ACT_NAMES = new Set(
  [...SURFACE_ACT_PATHS].map((path) => {
    if (path === APPROVE_PATH) return "approve";
    if (path === DROP_PATH) return "drop";
    if (path === SOURCE_PATH) return "source";
    if (path === CONSTITUTE_PATH) return "constitute";
    if (path === DRAFT_FROM_LIST_PATH) return "draft_from_list";
    if (path === ENROL_PATH) return "enrol";
    if (path === SET_ASIDE_PATH) return "set_aside";
    if (path === PREDICATE_PATH) return "apply_predicate";
    if (path === COMPLETE_PATH) return "complete";
    if (path === SUBMIT_PATH) return "submit";
    if (path === COLLECT_PATH) return "collect";
    if (path === ADOPT_PATH) return "adopt";
    if (path === ABANDON_PATH) return "abandon";
    if (path === CONSTITUTE_FROM_SET_PATH) return "constitute_from_working_set";
    return path;
  }),
);

/** One tool, bound to one route. The method is part of the table so a write cannot hide as a name. */
export type McpTool = {
  name: string;
  description: string;
  method: "get" | "post";
  path: string;
};

const draftStates = draftState.enumValues as unknown as [string, ...string[]];
const experimentStatuses = experimentStatus.enumValues as unknown as [string, ...string[]];

/**
 * The tools this surface serves. Explicit, beside `routes`. Not generated
 * from openapi.json: a small table does not justify a generic bridge.
 */
export const tools: readonly McpTool[] = [
  { name: "health", description: "Whether the surface is up.", method: "get", path: "/v1/health" },
  { name: "list_runs", description: "Runs of one process, newest first, at most 100.", method: "get", path: "/v1/runs" },
  { name: "get_run", description: "One run, as recorded.", method: "get", path: "/v1/runs/{id}" },
  {
    name: "list_run_looked",
    description: "What one run looked at, oldest first, at most 100: pass, outcome, the reason in words, the name and title shown, the company. Not the person's keys.",
    method: "get",
    path: "/v1/runs/{id}/looked",
  },
  {
    name: "list_experiments",
    description: "Experiments in one status, by slug, at most 100. Returns experiments only, never message drafts: for those, list_drafts or list_experiment_drafts.",
    method: "get",
    path: "/v1/experiments",
  },
  { name: "get_experiment", description: "One experiment by id: status, lane and type.", method: "get", path: "/v1/experiments/{id}" },
  { name: "get_experiment_by_slug", description: "One experiment by slug: status, lane and type.", method: "get", path: "/v1/experiments/slug/{slug}" },
  { name: "list_templates", description: "Templates of one experiment: variant, step, channel, subject, delay. At most 100.", method: "get", path: "/v1/experiments/{id}/templates" },
  {
    name: "list_experiment_drafts",
    description:
      "Message drafts of one experiment, oldest first, at most 100. Optional state. A draft here is a message written for one person under the experiment, not an experiment whose status is draft: for those, list_experiments.",
    method: "get",
    path: "/v1/experiments/{id}/drafts",
  },
  { name: "list_lists", description: "List keys, at most 100. No required parameter: a list has no state analogous to status.", method: "get", path: "/v1/lists" },
  { name: "list_list_members", description: "Members of one list, at most 100.", method: "get", path: "/v1/lists/{key}/members" },
  { name: "list_list_enrolments", description: "Enrolment state of the members of one list, at most 100.", method: "get", path: "/v1/lists/{key}/enrolments" },
  {
    name: "list_drafts",
    description:
      "Message drafts in one state, oldest first, at most 100. Recipient name, title and company; rendered text withheld when the person opted out. Returns messages only, never experiments, whatever their status: for those, list_experiments.",
    method: "get",
    path: "/v1/drafts",
  },
  { name: "list_working_sets", description: "Working sets by key, at most 100: how many members are included, set aside, completed, recorded and sealed (0100).", method: "get", path: "/v1/working-sets" },
  {
    name: "list_working_set_members",
    description: "Members of one working set, oldest first, at most 100: status, reason, the name and title the people source showed, the company, whether a completion and a seal reached each, and what that completion concluded (0100).",
    method: "get",
    path: "/v1/working-sets/{key}/members",
  },
  {
    name: "approve",
    description: "Approve one draft awaiting review. Needs a verified attestation; names the text and the subject's key (0093–0095).",
    method: "post",
    path: APPROVE_PATH,
  },
  {
    name: "drop",
    description: "Drop one draft before it is queued. Needs a verified attestation, a reason, and the subject's key (0098).",
    method: "post",
    path: DROP_PATH,
  },
  {
    name: "source",
    description: "Rehearse sourcing. Always dry: a surface does not spend (0098). Needs a verified attestation and a registry.",
    method: "post",
    path: SOURCE_PATH,
  },
  {
    name: "constitute",
    description: "Constitute and seal a list from a sourcing run. Needs a verified attestation (0098, 0092).",
    method: "post",
    path: CONSTITUTE_PATH,
  },
  {
    name: "draft_from_list",
    description: "Propose drafts from a sealed list. Live permitted: drafts stay inside (0098).",
    method: "post",
    path: DRAFT_FROM_LIST_PATH,
  },
  {
    name: "enrol",
    description: "Enrol from a sealed list. Live names the draft ids it sends; no subject's key (0098).",
    method: "post",
    path: ENROL_PATH,
  },
  {
    name: "set_aside",
    description: "Set members of a working set aside, by id, with a reason in words; a member a sealed list names is refused. Needs a verified attestation (0100).",
    method: "post",
    path: SET_ASIDE_PATH,
  },
  {
    name: "apply_predicate",
    description: "Apply a closed predicate, titleContains or companyDomainIs, to a working set: every included member it does not meet is set aside with why, and the predicate is kept on the set. Needs a verified attestation (0100).",
    method: "post",
    path: PREDICATE_PATH,
  },
  {
    name: "complete",
    description: "Refused: completing submits, then collects (0101). Call submit, then collect.",
    method: "post",
    path: COMPLETE_PATH,
  },
  {
    name: "submit",
    description:
      "Submit a working set: POST one job per member still to ask, write the ledger, return how many remain. When the find wrote no handle, resolve it first and commit each handle before the POST. Idempotent. completed is the set as it stands; submitted is what this call posted. remainingToResolve is how many still need a paid resolution. A dry submit announces the resolutions it would make. spent names resolution when it billed. Dry unless live; live only when the instance's manifest names a completeCeiling. Needs a verified attestation and a registry (0101, 0104).",
    method: "post",
    path: SUBMIT_PATH,
  },
  {
    name: "collect",
    description: "Collect a working set's recorded jobs: read each by id and write what came back. completed is the set as it stands; collected is what this call answered for. Posts nothing. Needs a verified attestation and a registry (0101).",
    method: "post",
    path: COLLECT_PATH,
  },
  {
    name: "adopt",
    description: "A person gives a job id for one member whose job the source holds and the kernel does not. Collect then reads it. Needs a verified attestation (0101).",
    method: "post",
    path: ADOPT_PATH,
  },
  {
    name: "abandon",
    description: "Close a run the host left running, with a reason. Not cancelled: nobody stopped the work. Needs a verified attestation (0101).",
    method: "post",
    path: ABANDON_PATH,
  },
  {
    name: "constitute_from_working_set",
    description: "Constitute and seal a list from a working set's included members a completion recorded and no list sealed yet. Needs a verified attestation (0100).",
    method: "post",
    path: CONSTITUTE_FROM_SET_PATH,
  },
  { name: "list_person_enrolments", description: "Enrolment state of one person, at most 100.", method: "get", path: "/v1/people/{id}/enrolments" },
  { name: "erasure_plan", description: "What erasure of one person would touch, without changing anything.", method: "get", path: "/v1/people/{id}/erasure" },
];

/**
 * A GET, or an act a surface may start. Any other write is refused. The
 * counter-witness removes one act name from the set; that POST then fails,
 * and the message still says « a GET, or an act a surface may start ».
 */
export function toolsAreGetsOrSurfaceActs(table: readonly { name: string; method: string }[]): void {
  for (const t of table) {
    const allowed =
      t.method.toLowerCase() === "get" || (t.method.toLowerCase() === "post" && SURFACE_ACT_NAMES.has(t.name));
    if (!allowed) {
      throw new Error(`MCP tool ${t.name} points at ${t.method}; a GET, or an act a surface may start`);
    }
  }
}

type Reply = { status: number; body: unknown; queryFailed?: string };

async function invoke(
  deps: McpDeps,
  tool: McpTool,
  args: Record<string, unknown>,
  claims?: VerifiedClaims,
): Promise<Reply> {
  const route = routes.find((r) => r.method === tool.method && r.path === tool.path);
  if (!route) throw new Error(`MCP tool ${tool.name} has no route ${tool.method} ${tool.path}`);
  const params: Record<string, string> = {};
  const query = new URLSearchParams();
  if (tool.path.includes("{id}") && typeof args.id === "string") params.id = args.id;
  if (tool.path.includes("{slug}") && typeof args.slug === "string") params.slug = args.slug;
  if (tool.path.includes("{key}") && typeof args.key === "string") params.key = args.key;
  if (tool.path === "/v1/runs" && typeof args.processKey === "string") query.set("processKey", args.processKey);
  if (tool.path === "/v1/experiments" && typeof args.status === "string") query.set("status", args.status);
  if (tool.path === "/v1/drafts" && typeof args.state === "string") query.set("state", args.state);
  if (tool.path === "/v1/experiments/{id}/drafts" && typeof args.state === "string") query.set("state", args.state);
  const body = SURFACE_ACT_NAMES.has(tool.name)
    ? Object.fromEntries(Object.entries(args).filter(([k]) => k !== "id" && k !== "key" && k !== "slug"))
    : undefined;
  try {
    return await route.handler({ ...deps } as ApiDeps, {
      params,
      query,
      body,
      ...(claims ? { attestation: claims } : {}),
    });
  } catch (error) {
    if (error instanceof BadRequest) return { status: 400, body: { refused: error.message } };
    if (error instanceof Refused) return { status: 422, body: { refused: error.message } };
    const { code, message } = queryFailure(error);
    return { status: 500, body: { refused: `${code} ${message}` }, queryFailed: `${code} ${message}` };
  }
}

function asText(reply: Reply) {
  const body = reply.body as Record<string, unknown>;
  // A 4xx is a failed tool call. The body stays in the text and in structuredContent.
  const failed = reply.status >= 400;
  return {
    content: [{ type: "text" as const, text: JSON.stringify(body) }],
    structuredContent: body,
    ...(failed ? { isError: true as const } : {}),
  };
}

const digest = (s: string) => createHash("sha256").update(s).digest();

function toolOf(name: string): McpTool {
  const tool = tools.find((t) => t.name === name);
  if (!tool) throw new Error(`no MCP tool ${name}`);
  return tool;
}

/**
 * The request handler. Refuses to exist without a token long enough to be
 * one, and compares it before any tool runs — same shape as `createApi`.
 */
export function createMcp(deps: McpDeps): (req: IncomingMessage, res: ServerResponse) => void {
  if (typeof deps.token !== "string" || deps.token.length < MIN_TOKEN) {
    throw new Error(`the MCP surface needs the instance's token, at least ${MIN_TOKEN} characters`);
  }
  const expected = digest(deps.token);
  const resource = resourceOf(deps.attestation);
  const challenge = resource ? `Bearer resource_metadata="${resource.url}"` : undefined;
  toolsAreGetsOrSurfaceActs(tools);
  // Loaded on the first presented token, and kept: the key set is remembered
  // for the life of this surface. Absent the four values, `jose` is not loaded.
  let attestation: Promise<(token: string) => Promise<VerifiedClaims>> | undefined;
  const verifyPresented = (token: string) => {
    const config = deps.attestation;
    if (!config) return undefined;
    attestation ??= import("./attest.js").then((mod) => mod.createAttestation(config));
    return attestation.then((verify) => verify(token));
  };

  return (req, res) => {
    const requestId = requestIdOf(req);
    const refuse = (status: number, refused: string, reason: string) => {
      logRefusal(req, status, reason, requestId);
      if (res.headersSent) return;
      const headers: Record<string, string> = { "content-type": "application/json" };
      // A 401 names the document. A 500 does not: the client is not being asked to authenticate.
      if (status === 401 && challenge) headers["www-authenticate"] = challenge;
      res.writeHead(status, headers);
      res.end(JSON.stringify({ refused, requestId }));
    };

    function serve(claims?: VerifiedClaims) {
      const show = (reply: Reply) => {
        if (reply.queryFailed) {
          logQuery(req, 500, reply.queryFailed, requestId);
          const body = { ...(reply.body as Record<string, unknown>), requestId };
          return asText({ status: 500, body });
        }
        if (reply.status < 400) return asText(reply);
        const body =
          typeof reply.body === "object" && reply.body !== null
            ? { ...(reply.body as Record<string, unknown>), requestId }
            : { refused: "refused", requestId };
        const reason = typeof body.refused === "string" ? body.refused : "refused";
        logRefusal(req, reply.status, reason, requestId);
        return asText({ status: reply.status, body });
      };

      void (async () => {
        const server = new McpServer({ name: "werunfoundry", version: "0.1.0" });

        server.registerTool("health", { description: toolOf("health").description, inputSchema: {} }, async () =>
          show(await invoke(deps, toolOf("health"), {})),
        );

        server.registerTool(
          "list_runs",
          { description: toolOf("list_runs").description, inputSchema: { processKey: z.string() } },
          async ({ processKey }) => show(await invoke(deps, toolOf("list_runs"), { processKey })),
        );

        server.registerTool(
          "get_run",
          { description: toolOf("get_run").description, inputSchema: { id: z.string().uuid() } },
          async ({ id }) => show(await invoke(deps, toolOf("get_run"), { id })),
        );

        server.registerTool(
          "list_run_looked",
          { description: toolOf("list_run_looked").description, inputSchema: { id: z.string().uuid() } },
          async ({ id }) => show(await invoke(deps, toolOf("list_run_looked"), { id })),
        );

        server.registerTool(
          "list_experiments",
          { description: toolOf("list_experiments").description, inputSchema: { status: z.enum(experimentStatuses) } },
          async ({ status }) => show(await invoke(deps, toolOf("list_experiments"), { status })),
        );

        server.registerTool(
          "get_experiment",
          { description: toolOf("get_experiment").description, inputSchema: { id: z.string().uuid() } },
          async ({ id }) => show(await invoke(deps, toolOf("get_experiment"), { id })),
        );

        server.registerTool(
          "get_experiment_by_slug",
          { description: toolOf("get_experiment_by_slug").description, inputSchema: { slug: z.string() } },
          async ({ slug }) => show(await invoke(deps, toolOf("get_experiment_by_slug"), { slug })),
        );

        server.registerTool(
          "list_templates",
          { description: toolOf("list_templates").description, inputSchema: { id: z.string().uuid() } },
          async ({ id }) => show(await invoke(deps, toolOf("list_templates"), { id })),
        );

        server.registerTool(
          "list_experiment_drafts",
          {
            description: toolOf("list_experiment_drafts").description,
            inputSchema: { id: z.string().uuid(), state: z.enum(draftStates).optional() },
          },
          async ({ id, state }) => show(await invoke(deps, toolOf("list_experiment_drafts"), { id, ...(state !== undefined ? { state } : {}) })),
        );

        server.registerTool("list_lists", { description: toolOf("list_lists").description, inputSchema: {} }, async () =>
          show(await invoke(deps, toolOf("list_lists"), {})),
        );

        server.registerTool(
          "list_list_members",
          { description: toolOf("list_list_members").description, inputSchema: { key: z.string() } },
          async ({ key }) => show(await invoke(deps, toolOf("list_list_members"), { key })),
        );

        server.registerTool(
          "list_list_enrolments",
          { description: toolOf("list_list_enrolments").description, inputSchema: { key: z.string() } },
          async ({ key }) => show(await invoke(deps, toolOf("list_list_enrolments"), { key })),
        );

        server.registerTool(
          "list_drafts",
          {
            description: toolOf("list_drafts").description,
            inputSchema: { state: z.enum(draftStates) },
          },
          async ({ state }) => show(await invoke(deps, toolOf("list_drafts"), { state })),
        );

        const asPerson = async (name: string, args: Record<string, unknown>) => {
          // The instance bearer alone does not write a person (0093, 0098).
          if (!claims) {
            return show({
              status: 403,
              body: { refused: "a person cannot act through this API: its token says who holds it, not who acts (decision 0040)", requestId },
            });
          }
          return show(await invoke(deps, toolOf(name), args, claims));
        };

        server.registerTool(
          "approve",
          {
            description: toolOf("approve").description,
            inputSchema: {
              id: z.string().uuid(),
              renderedSubject: z.string().nullable(),
              renderedBody: z.string(),
              subjectKey: z.string(),
            },
          },
          async (args) => asPerson("approve", args),
        );

        server.registerTool(
          "drop",
          {
            description: toolOf("drop").description,
            inputSchema: { id: z.string().uuid(), reason: z.string(), subjectKey: z.string() },
          },
          async (args) => asPerson("drop", args),
        );

        server.registerTool(
          "source",
          {
            description: toolOf("source").description,
            inputSchema: {
              maxAge: z.number().int().min(1),
              maxPeople: z.number().int().min(1),
              want: z.array(z.string()).optional(),
              perCompany: z.number().int().min(1).optional(),
              limit: z.number().int().min(1).optional(),
              live: z.boolean().optional(),
            },
          },
          async (args) => asPerson("source", args),
        );

        server.registerTool(
          "constitute",
          {
            description: toolOf("constitute").description,
            inputSchema: { key: z.string(), fromRun: z.string().uuid(), description: z.string().optional() },
          },
          async (args) => asPerson("constitute", args),
        );

        server.registerTool(
          "draft_from_list",
          {
            description: toolOf("draft_from_list").description,
            inputSchema: {
              list: z.string(),
              experiment: z.string().uuid(),
              template: z.string().uuid(),
              autonomyAfter: z.number().int().min(1),
              live: z.boolean().optional(),
            },
          },
          async (args) => asPerson("draft_from_list", args),
        );

        server.registerTool(
          "enrol",
          {
            description: toolOf("enrol").description,
            inputSchema: {
              sequence: z.string(),
              channel: z.string(),
              maxAge: z.number().int().min(1),
              list: z.string(),
              experiment: z.string().uuid(),
              live: z.boolean().optional(),
              draftIds: z.array(z.string().uuid()).optional(),
              solicited: z.boolean().optional(),
              capMax: z.number().int().min(1).optional(),
              capDays: z.number().int().min(1).optional(),
              reactiveWithin: z.number().int().min(1).optional(),
              senders: z.array(z.string()).optional(),
            },
          },
          async (args) => asPerson("enrol", args),
        );

        server.registerTool("list_working_sets", { description: toolOf("list_working_sets").description, inputSchema: {} }, async () =>
          show(await invoke(deps, toolOf("list_working_sets"), {})),
        );

        server.registerTool(
          "list_working_set_members",
          { description: toolOf("list_working_set_members").description, inputSchema: { key: z.string() } },
          async ({ key }) => show(await invoke(deps, toolOf("list_working_set_members"), { key })),
        );

        server.registerTool(
          "set_aside",
          {
            description: toolOf("set_aside").description,
            inputSchema: { key: z.string(), memberIds: z.array(z.string().uuid()).min(1), reason: z.string() },
          },
          async (args) => asPerson("set_aside", args),
        );

        server.registerTool(
          "apply_predicate",
          {
            description: toolOf("apply_predicate").description,
            inputSchema: {
              key: z.string(),
              predicate: z.object({ titleContains: z.string().optional(), companyDomainIs: z.string().optional() }).strict(),
            },
          },
          async (args) => asPerson("apply_predicate", args),
        );

        server.registerTool(
          "complete",
          {
            description: toolOf("complete").description,
            inputSchema: { key: z.string(), maxAge: z.number().int().min(1), want: z.array(z.string()).optional(), live: z.boolean().optional() },
          },
          async (args) => asPerson("complete", args),
        );

        server.registerTool(
          "submit",
          {
            description: toolOf("submit").description,
            inputSchema: { key: z.string(), maxAge: z.number().int().min(1), want: z.array(z.string()).optional(), live: z.boolean().optional() },
          },
          async (args) => asPerson("submit", args),
        );

        server.registerTool(
          "collect",
          {
            description: toolOf("collect").description,
            inputSchema: { key: z.string(), maxAge: z.number().int().min(1), want: z.array(z.string()).optional(), live: z.boolean().optional() },
          },
          async (args) => asPerson("collect", args),
        );

        server.registerTool(
          "adopt",
          {
            description: toolOf("adopt").description,
            inputSchema: { key: z.string(), memberId: z.string().uuid(), jobId: z.string() },
          },
          async (args) => asPerson("adopt", args),
        );

        server.registerTool(
          "abandon",
          {
            description: toolOf("abandon").description,
            inputSchema: { id: z.string().uuid(), reason: z.string() },
          },
          async (args) => asPerson("abandon", args),
        );

        server.registerTool(
          "constitute_from_working_set",
          {
            description: toolOf("constitute_from_working_set").description,
            inputSchema: { key: z.string(), list: z.string(), description: z.string().optional() },
          },
          async (args) => asPerson("constitute_from_working_set", args),
        );

        server.registerTool(
          "list_person_enrolments",
          { description: toolOf("list_person_enrolments").description, inputSchema: { id: z.string().uuid() } },
          async ({ id }) => show(await invoke(deps, toolOf("list_person_enrolments"), { id })),
        );

        server.registerTool(
          "erasure_plan",
          { description: toolOf("erasure_plan").description, inputSchema: { id: z.string().uuid() } },
          async ({ id }) => show(await invoke(deps, toolOf("erasure_plan"), { id })),
        );

        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: undefined,
          enableJsonResponse: true,
        });
        res.on("close", () => {
          void transport.close();
          void server.close();
        });
        await server.connect(transport);
        await transport.handleRequest(req, res);
      })().catch((error: unknown) => {
        // The body stays the generic sentence. The line carries what was thrown.
        const message = error instanceof Error ? error.message : "the request could not be read";
        refuse(500, "the MCP surface failed", message);
      });
    }

    const why = tokenRefusal(req.headers.authorization, expected);
    if (why) {
      const header = req.headers.authorization;
      const presented = typeof header === "string" && header.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
      // A token in three parts is an attestation, when the host named the four
      // values. A verified one opens the same reads the instance bearer opens,
      // and is the only proof that opens approve.
      const verification = deps.attestation && presented.split(".").length === 3 ? verifyPresented(presented) : undefined;
      if (verification) {
        void verification.then(
          (claims) => serve(claims),
          (error: unknown) => refuse(401, "the instance's token is required", error instanceof Error ? error.message : why),
        );
        return;
      }
      return refuse(401, "the instance's token is required", why);
    }
    // Instance bearer: reads yes, approve no (claims stay undefined).
    serve();
  };
}
