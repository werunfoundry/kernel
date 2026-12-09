import { boot, type BootOptions, type BootResult } from "./boot.js";

/** What a caller passes. The importer is not optional: this file does not invent one. */
export type ComposeOptions = Omit<BootOptions, "importModule">;

/**
 * The composition root.
 *
 * Commands call `boot` and the resolver loads each module itself. A host has
 * no terminal, so the instance's wiring — a module under `scripts/` (decision
 * 0084) — passes the importer here, and this is the one place that passes it
 * on. This file does not serve, and it does not decide when anything runs.
 *
 * The importer has to come from the instance. A bare specifier imported from
 * this package cannot see what the instance installed (decision 0007).
 */
export function compose(
  options: ComposeOptions & { importModule: NonNullable<BootOptions["importModule"]> },
): Promise<BootResult> {
  if (typeof options.importModule !== "function") {
    return Promise.resolve({
      ok: false,
      issues: [
        {
          severity: "error",
          at: "importModule",
          message: "the composition root takes the instance's importer and does not import on its own (decision 0007)",
        },
      ],
    });
  }
  return boot({ root: options.root, env: options.env, manifest: options.manifest, importModule: options.importModule });
}
