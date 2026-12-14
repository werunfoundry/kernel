# Bin naming stays flat

The prefix `kernel-` flattens core, relations and acquisition into one
namespace. `approve`, `source`, `enrol`, `acknowledge`, `stop-protected` are
all acquisition; `list`, `stage`, `relationship`, `erase` are relations. The
day a second domain wants `approve`, the name is taken by the first arrival.
These are also the bins of a public package.

Nothing is renamed now. `kernel-draft` is `kernel-draft`.

## Options (for when the trigger fires)

1. **Domain prefix** — `acquisition-approve`, `relations-erase`, …
   Cost to what exists: every call, every doc, every instance script, muscle
   memory. Cost to the published package: bump and deprecate the old bins, or
   cut them. Collision solved by construction.

2. **One binary, subcommands** — `kernel acquisition approve`,
   `kernel relations erase`.
   Cost to what exists: the same surface to migrate, plus a router to keep.
   Cost to the published package: one canonical bin; today's `kernel-*` become
   aliases or leave. Collision solved in the subcommand tree.

3. **Flat, prefix only on collision** — keep `kernel-approve`; a later domain
   takes `kernel-<domain>-approve` (or the reverse).
   Cost to what exists: none until a conflict. Cost to the published package:
   a permanent asymmetry (first arrival unprefixed).

## What `formerly:` (0046) already recovers

Migration records under a former domain name, and a refusal when both names
carry records. Not the schema (the domain's own migration), not the data, not
process keys or event types already written, and not the bins: 0046 keeps
`kernel-source`, `kernel-enrol` and the others under their names. Renaming
bins stays a published-package act (alias / deprecation), outside `formerly:`.

## When the scheme is reopened

The naming scheme is arbitrated at the first of these two events, and not
before:

- a second domain wants a bin name already taken;
- the first public release of the kernel.

Reason: 0046 decides that bins keep their names; no second domain is planned
for the current instance; renaming after a public release costs third parties.
