/**
 * core/runtime — a database connection, made with the instance's own driver.
 *
 * The kernel declares no driver (see `run.ts`, decision 0010). The commands
 * it ships — verify, migrate, enrol — connect with the `pg` and `drizzle-orm`
 * the instance installed, resolved from the instance root as decision 0007
 * resolves every name the instance chose.
 *
 * One `Client` is one socket. When the server drops it, that object stays
 * not queryable and every later read fails with the same sentence. A `Pool`
 * of `max: 1` still opens one connection for one run, and replaces a socket
 * the server ended. That is what a long-lived surface needs of `connect`.
 */

import { resolvePackage } from "./resolve.js";
import type { Database } from "./run.js";

export interface Connection {
  db: Database;
  end(): Promise<void>;
}

/**
 * Host and database name only — never user, password, port or the raw URL.
 * Commands print this before they connect, so a refusal names which base it
 * spoke to.
 */
export function namedDatabase(url: string): string {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname;
    const name = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
    if (!host || !name) return "database: the connection string names no host or database";
    return `database: ${host} ${name}`;
  } catch {
    return "database: the connection string could not be named";
  }
}

export async function connect(url: string, root: string, who = "this command"): Promise<Connection> {
  let pg: {
    Pool: new (config: { connectionString: string; max: number }) => {
      connect(): Promise<{ release(): void }>;
      end(): Promise<void>;
      on(event: "error", listener: (error: Error) => void): void;
    };
  };
  let drizzle: (client: unknown) => unknown;
  try {
    pg = ((await import(resolvePackage("pg", root))) as { default: typeof pg }).default;
    ({ drizzle } = (await import(resolvePackage("drizzle-orm/node-postgres", root))) as { drizzle: typeof drizzle });
  } catch (error) {
    throw new Error(
      `${who} connects with this instance's own pg and drizzle-orm, and could not load them — ` +
        `add both to its dependencies (${(error as Error).message.split("\n")[0]})`,
    );
  }
  const pool = new pg.Pool({ connectionString: url, max: 1 });
  // An idle client the server drops emits "error" on the pool. Without a
  // listener that is an uncaught exception, and the process dies with a stack
  // trace instead of a report. The pool discards that client; the next query
  // opens another.
  pool.on("error", () => {});
  // Establish one connection before returning, so a refused URL fails here
  // the way a `Client.connect()` used to, not on the first query.
  const opened = await pool.connect();
  opened.release();
  return { db: drizzle(pool) as Database, end: () => pool.end() };
}
