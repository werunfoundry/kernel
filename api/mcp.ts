/**
 * mcp — the kernel's surface over Streamable HTTP (stateless).
 *
 * The tool table sits beside `routes`. A tool names a route; the test holds
 * them equal for the reads and for approve, and refuses any other write. The
 * instance's token is compared here, as `createApi` does: a shared bearer,
 * not an identity (decision 0090). Approve needs a verified attestation
 * (0093); the instance bearer alone does not write a person.
 */

import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

import { draftState } from "@werunfoundry/acquisition/db/schema";
import { experimentStatus } from "@werunfoundry/core/db/schema";
import type { DomainManifest } from "@werunfoundry/core/manifest/types";
import type { Fingerprinter } from "@werunfoundry/core/runtime/fingerprint";
import type { Database } from "@werunfoundry/core/runtime/run";

import type { AttestationConfig, VerifiedClaims } from "./attest.js";
import { resourceOf } from "./protected-resource.js";
import {
  APPROVE_PATH,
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
   * the reads. Approve needs that verification: the instance bearer alone
   * does not write a person (0093).
   */
  attestation?: AttestationConfig;
};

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
  { name: "list_experiments", description: "Experiments in one status, by slug, at most 100.", method: "get", path: "/v1/experiments" },
  { name: "get_experiment", description: "One experiment by id: status, lane and type.", method: "get", path: "/v1/experiments/{id}" },
  { name: "get_experiment_by_slug", description: "One experiment by slug: status, lane and type.", method: "get", path: "/v1/experiments/slug/{slug}" },
  { name: "list_templates", description: "Templates of one experiment: variant, step, channel, subject, delay. At most 100.", method: "get", path: "/v1/experiments/{id}/templates" },
  { name: "list_experiment_drafts", description: "Drafts of one experiment, oldest first, at most 100. Optional state.", method: "get", path: "/v1/experiments/{id}/drafts" },
  { name: "list_lists", description: "List keys, at most 100. No required parameter: a list has no state analogous to status.", method: "get", path: "/v1/lists" },
  { name: "list_list_members", description: "Members of one list, at most 100.", method: "get", path: "/v1/lists/{key}/members" },
  { name: "list_list_enrolments", description: "Enrolment state of the members of one list, at most 100.", method: "get", path: "/v1/lists/{key}/enrolments" },
  { name: "list_drafts", description: "Drafts in one state, oldest first, at most 100. Recipient name, title and company; rendered text withheld when the person opted out.", method: "get", path: "/v1/drafts" },
  {
    name: "approve",
    description: "Approve one draft awaiting review. Needs a verified attestation; names the text and the subject's key (0093–0095).",
    method: "post",
    path: APPROVE_PATH,
  },
  { name: "list_person_enrolments", description: "Enrolment state of one person, at most 100.", method: "get", path: "/v1/people/{id}/enrolments" },
  { name: "erasure_plan", description: "What erasure of one person would touch, without changing anything.", method: "get", path: "/v1/people/{id}/erasure" },
];

/**
 * A GET, or approve. Any other write is refused. The counter-witness removes
 * only the approve name from the exception; another POST then passes a guard
 * whose message still says « a GET, or approve ».
 */
export function toolsAreGetsOrApprove(table: readonly { name: string; method: string }[]): void {
  for (const t of table) {
    const allowed = t.method.toLowerCase() === "get" || (t.method.toLowerCase() === "post" && t.name === "approve");
    if (!allowed) {
      throw new Error(`MCP tool ${t.name} points at ${t.method}; a GET, or approve`);
    }
  }
}

/** @deprecated Prefer toolsAreGetsOrApprove. Kept so a strip of the old name still finds the guard. */
export const toolsAreReads = toolsAreGetsOrApprove;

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
  const body =
    tool.name === "approve"
      ? {
          renderedSubject: args.renderedSubject,
          renderedBody: args.renderedBody,
          subjectKey: args.subjectKey,
        }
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
  toolsAreGetsOrApprove(tools);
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
          async ({ id, renderedSubject, renderedBody, subjectKey }) => {
            // The instance bearer alone does not write a person (0093).
            if (!claims) {
              return show({
                status: 403,
                body: { refused: "a person cannot act through this API: its token says who holds it, not who acts (decision 0040)", requestId },
              });
            }
            return show(await invoke(deps, toolOf("approve"), { id, renderedSubject, renderedBody, subjectKey }, claims));
          },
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
