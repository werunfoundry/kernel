import { compose as composeRoot, type ComposeOptions } from "@werunfoundry/core/runtime/compose";

/**
 * The instance's wiring (decision 0084).
 *
 * The host does not load this file. It passes the importer, from here, into
 * the composition root — the one place that passes it on. A bare specifier
 * then resolves from this module, which is a file of the instance (decision
 * 0007).
 */
export const importModule = (specifier: string): Promise<unknown> => import(specifier);

export function compose(options: ComposeOptions): ReturnType<typeof composeRoot> {
  return composeRoot({ root: options.root, env: options.env, manifest: options.manifest, importModule });
}
