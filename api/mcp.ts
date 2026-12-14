/**
 * mcp — the kernel's read surface over Streamable HTTP (stateless).
 *
 * The tool table sits beside `routes`. A tool names a route; the test holds
 * them equal for reads, and refuses a tool that is not a GET. The instance's
 * token is compared here, as `createApi` does: a shared bearer, not an
 * identity (decision 0090).
 */

import { createHash, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

import { draftState } from "@werunfoundry/acquisition/db/schema";
import type { DomainManifest } from "@werunfoundry/core/manifest/types";
import type { Fingerprinter } from "@werunfoundry/core/runtime/fingerprint";
import type { Database } from "@werunfoundry/core/runtime/run";

import { MIN_TOKEN, routes, type ApiDeps } from "./server.js";

export type McpDeps = {
  db: Database;
  fingerprints: Fingerprinter;
  domains: readonly DomainManifest[];
  token: string;
};

/** One tool, bound to one route. The method is part of the table so a write cannot hide as a name. */
export type McpTool = {
  name: string;
  description: string;
  method: "get";
  path: string;
};

/**
 * The tools this surface serves. Explicit, beside `routes`. Not generated
 * from openapi.json: five reads do not justify a generic bridge.
 */
export const tools: readonly McpTool[] = [
  { name: "health", description: "Whether the surface is up.", method: "get", path: "/v1/health" },
  { name: "list_runs", description: "Runs of one process, newest first, at most 100.", method: "get", path: "/v1/runs" },
  { name: "get_run", description: "One run, as recorded.", method: "get", path: "/v1/runs/{id}" },
  { name: "list_drafts", description: "Drafts in one state, oldest first, at most 100.", method: "get", path: "/v1/drafts" },
  { name: "erasure_plan", description: "What erasure of one person would touch, without changing anything.", method: "get", path: "/v1/people/{id}/erasure" },
];

/** Refuses a tool whose route is not a GET. The counter-witness removes only this check. */
export function toolsAreReads(table: readonly { name: string; method: string }[]): void {
  for (const t of table) {
    if (t.method.toLowerCase() !== "get") {
      throw new Error(`MCP tool ${t.name} points at ${t.method}; only GET is served`);
    }
  }
}

type Reply = { status: number; body: unknown };

async function invoke(
  deps: McpDeps,
  tool: McpTool,
  args: Record<string, unknown>,
): Promise<Reply> {
  const route = routes.find((r) => r.method === tool.method && r.path === tool.path);
  if (!route) throw new Error(`MCP tool ${tool.name} has no route ${tool.method} ${tool.path}`);
  const params: Record<string, string> = {};
  const query = new URLSearchParams();
  if (tool.path.includes("{id}") && typeof args.id === "string") params.id = args.id;
  if (tool.path === "/v1/runs" && typeof args.processKey === "string") query.set("processKey", args.processKey);
  if (tool.path === "/v1/drafts" && typeof args.state === "string") query.set("state", args.state);
  // Handlers that need ApiDeps.token never run here: every tool is a GET, and
  // GET handlers do not read the token. Pass the surface's own so the type holds.
  return route.handler({ ...deps } as ApiDeps, { params, query, body: undefined });
}

function asText(reply: Reply) {
  return { content: [{ type: "text" as const, text: JSON.stringify(reply.body) }], structuredContent: reply.body as Record<string, unknown> };
}

const digest = (s: string) => createHash("sha256").update(s).digest();

/**
 * The request handler. Refuses to exist without a token long enough to be
 * one, and compares it before any tool runs — same shape as `createApi`.
 */
export function createMcp(deps: McpDeps): (req: IncomingMessage, res: ServerResponse) => void {
  if (typeof deps.token !== "string" || deps.token.length < MIN_TOKEN) {
    throw new Error(`the MCP surface needs the instance's token, at least ${MIN_TOKEN} characters`);
  }
  const expected = digest(deps.token);
  toolsAreReads(tools);

  const refuse = (res: ServerResponse, status: number, refused: string) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify({ refused }));
  };

  return (req, res) => {
    const header = req.headers.authorization ?? "";
    const given = header.startsWith("Bearer ") ? header.slice(7) : "";
    // Hashed first, so the comparison takes the same time whatever the length.
    if (!timingSafeEqual(digest(given), expected)) {
      return refuse(res, 401, "the instance's token is required");
    }

    void (async () => {
      const server = new McpServer({ name: "werunfoundry", version: "0.1.0" });

      server.registerTool("health", { description: tools[0]!.description, inputSchema: {} }, async () => asText(await invoke(deps, tools[0]!, {})));

      server.registerTool(
        "list_runs",
        { description: tools[1]!.description, inputSchema: { processKey: z.string() } },
        async ({ processKey }) => asText(await invoke(deps, tools[1]!, { processKey })),
      );

      server.registerTool(
        "get_run",
        { description: tools[2]!.description, inputSchema: { id: z.string().uuid() } },
        async ({ id }) => asText(await invoke(deps, tools[2]!, { id })),
      );

      server.registerTool(
        "list_drafts",
        {
          description: tools[3]!.description,
          inputSchema: { state: z.enum(draftState.enumValues as unknown as [string, ...string[]]) },
        },
        async ({ state }) => asText(await invoke(deps, tools[3]!, { state })),
      );

      server.registerTool(
        "erasure_plan",
        { description: tools[4]!.description, inputSchema: { id: z.string().uuid() } },
        async ({ id }) => asText(await invoke(deps, tools[4]!, { id })),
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
    })().catch(() => {
      if (!res.headersSent) {
        refuse(res, 500, "the MCP surface failed");
      }
    });
  };
}
