# 0102 — A process that listens refuses a catalog the packages do not match

Completes [0090](0090-a-host-may-mount-more-than-one-published-surface.md).
0090 is the rule of every entry that listens: compose, connect, mount a
published surface, and do not decide. This decision adds the refusal that
must happen before the first request is answered. Calling `checkCatalog`
is the kernel refusing; it is not the entry deciding.

rests on [0084](0084-a-hosted-entrys-file-is-at-the-instance-root.md).
The file the host loads is a file of the instance, under `api/`.

## What was found

On `main` at `9653408`.

`checkCatalog` compares journal hashes and enum labels to the live
catalog (`core/runtime/catalog.ts`). `kernel-verify` calls it.
`api/bin/serve.ts` calls it, then listens. The hosted entries do not.
They compose, connect, and mount. A deploy whose packages were ahead of
the catalog served tools against missing hashes and missing enum labels.
The first write failed with `22P02`. The guard existed. It was not on
the path that is deployed.

A test of one entry would have stayed green: `serve.ts` already called
`checkCatalog`, and the hosted entry did not. That is the hole a third
entry would reopen.

`checkCatalog` today is sequential. On this commit it is twenty-one
round trips: for each of three layers, whether the bookkeeping table
exists and which hashes it holds, then one read of labels per enum in
the latest snapshot. "Tens to a hundred milliseconds, colocated" is an
extrapolation, not a measurement. A hosted cold start against a cold
database is not the colocated warm case.

The hosted entries already keep a `starting` promise: compose once per
isolate, not once per request. Nothing tests that the catalog check
rides that promise.

## Decided

**Every entry that listens calls `checkCatalog` after `connect` and
before it answers a request.** The refusal is total: neither read nor
write. The process does not listen. The message is `CATALOG_REMEDY`.
An entry that starts while a migration is in flight refuses. That
refusal is not relaxed.

**The witness is structural.** `scripts/check.mjs` refuses a kernel
file that listens and does not call `checkCatalog`. The instance check
(`kernel-check-instance`) refuses a hosted entry under `api/` that does
not. `scripts/check.mjs` does not see an instance; the hosted entry is
the path that failed, so the instance check carries the same rule
there. Removing the call from an entry fails that check, not a test of
that entry. A later entry is caught by the check, not by remembering to
write a test for it.

The hosted entry may import `@werunfoundry/core/runtime/catalog`. That
import is the refusal, not a decision.

**The check runs once per isolate, never per request.** It sits inside
the `starting` promise the hosted entry already keeps. That once has
its own test: two requests, one check.

**The cost is reduced, or it is measured.** The build either cuts the
round trips, or it measures a hosted cold start against a cold database
and records the figure. An extrapolation is not that figure.

**The refusal stands on its own.** It does not assume that migrate ran
before deploy, that a pipeline exists, or that this instance's workflow
is the procedure. Another instance that deploys first still refuses.

## Not decided here

**A column inventory.** The check stays journal hashes and enum labels.
A missing column (`42703`) is still not covered.

**Auto-migration.** The process does not migrate itself at start.

**The instance workflow `on: push: main`, and the pipeline
migrate-then-deploy.** Those are a later decision, for the instance
that has them. This decision does not depend on them.

## Rules out

- A local test of one entry as the witness that every entry that
  listens calls `checkCatalog`.
- Serving, reading or writing, while the catalog and the packages
  disagree.
- Running the catalog check on every request.
- Holding this refusal because migrate is expected to have run first.
- Stating a colocated duration that was not measured on a hosted cold
  start.

## Would reverse it

A host that can refuse before the isolate answers, without the entry
calling `checkCatalog`. Or a catalog the packages cannot get ahead of,
so that listening against a stale catalog is impossible.

## Not built yet

- The structural checks: `scripts/check.mjs` for a kernel file that
  listens, `kernel-check-instance` for a hosted entry under `api/`.
- The hosted entries calling `checkCatalog` inside `starting`.
- `@werunfoundry/core/runtime/catalog` on the hosted-entry allowlist.
- Fewer round trips, or a measured hosted cold-start figure.
- The test that two requests run the check once.
