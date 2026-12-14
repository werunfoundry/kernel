/**
 * The MCP tool table matches the read routes, and only GET. The GET check is
 * counter-checked by removing only that check: the same planted write tool
 * is then accepted.
 */

import { strict as assert } from "node:assert";
import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, describe, it } from "node:test";

import { routes } from "./server.js";
import { tools, toolsAreReads } from "./mcp.js";

const here = import.meta.dirname;
const unguarded = join(here, `mcp-unguarded-${process.pid}.ts`);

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
