# 0084 — A hosted entry is a file at the instance root

> Superseded in part by [0090](0090-a-host-may-mount-more-than-one-published-surface.md):
> the rule is that the entry does not decide; `createApi` was the only
> published surface then, and a second surface that does not decide either
> honours the same rule.

> Built by #172, in part: the wiring `scripts/compose.ts`, whose imports the
> check reads — the composition root, and not a domain's `runtime/` or a
> schema. The hosted entry under `api/` is not built. The allowed paths are
> unchanged, and the check still does not read what any other file imports.

> Built by #173: the check reads a file under `api/`. Permitted, and nothing
> else: the wiring under `scripts/`; `@werunfoundry/api` and
> `@werunfoundry/api/openapi.json`; `boot`, `connect` and `compose` from
> `@werunfoundry/core`; a `node:` module. A domain package's own entry is
> refused — `@werunfoundry/relations`, `@werunfoundry/acquisition` and
> `@werunfoundry/core` re-export `db/schema` from `index.ts`. Declaring a
> schema with `pgSchema(` is the same guard.

rests on [0025](0025-an-instance-consumes-what-is-published.md).
The engine arrives as a package. What gets deployed is the instance, so the
file a host loads has to be a file of that project.

## What was found

`kernel-check-instance` admits code under `adapters/`, under `scripts/`, and
as `drizzle.config.ts`. Any other code fails with "an instance holds
adapters, not code — this belongs in adapters/, or in the engine"
(`check-instance.mjs`, the allowed-path check). A file under `api/` is such
a file.

The host that served the measurement loaded a file in `api/` at the project
root. It did not load a file under `scripts/`. A wiring module in `scripts/`
already passes this check. It is not the file the host loads.

The engine's server is a command, `api/bin/serve.ts`, run from an instance's
directory. It calls `boot` with that directory and the environment. It is
not a file of the instance, and the host did not load it.

A domain publishes its `runtime/`. That is the code a run uses to decide
who is reached, skipped, or stopped. The path check does not read imports.
Admitting `api/` without saying what it may import would make that
directory the place domain logic returns to the instance, and the sentence
"an instance holds adapters, not code" would no longer mean anything.

## Decided

**The check learns that an instance may carry a hosted entry, and the entry
is a file under `api/`.** That is the file the host loads. The wiring stays
in `scripts/`, which the check already allows.

**The entry composes and routes. It does not decide.** It may import the
wiring module under `scripts/`, and the surface the engine packages
export for a caller. A domain publishes its `runtime/`, and publication
is not permission to call it from the entry. Importing it is the entry
deciding.

**What it calls is `@werunfoundry/api`.** It mounts `createApi`, that
package's published export, after `boot` and `connect` from
`@werunfoundry/core`. The package is what reaches a domain's `runtime/`.
The entry does not, and it does not invent a second way to.

**`api/` does not become a second place for an adapter or a schema.** The
refusals an adapter already gets for importing a schema or declaring one
apply to a file under `api/` too. Reading the environment is the process's,
as it already is for `scripts/`: the entry receives what the host injected
and hands it on.

## Rules out

- Treating `scripts/` as the file the host loads. It holds the wiring. The
  host did not load it.
- Putting the hosted entry in the engine. The engine is a package inside
  the instance (0025), and the host loads a file of the project.
- An `api/` file that imports a domain's `runtime/`, copies a decision into
  itself, or imports a schema or declares one.

## Would reverse it

A host that loads the engine's server as the project's entry and still
follows the instance's own modules from there. The host that was measured
loads a file in the instance.

## Not built yet

The allowed paths are unchanged. The check does not read what a file
imports, and the schema refusal still applies only under `adapters/`. No
instance carries an `api/` file. Nothing here adds one.
