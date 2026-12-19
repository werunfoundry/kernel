# 0090 — A host may mount more than one published surface

> Completed by [0102](0102-a-process-that-listens-refuses-a-catalog-the-packages-do-not-match.md):
> every entry that listens calls `checkCatalog` after `connect` and
> before it answers a request. The refusal is total. Calling the check
> is the kernel refusing, not the entry deciding.

Supersedes in part [0084](0084-a-hosted-entrys-file-is-at-the-instance-root.md).
The rule is that the entry does not decide. `createApi` was the only
published surface when 0084 was written. A second surface that does not
decide either honours the same rule.

## What was found

0084, *What it calls is `@werunfoundry/api`*: "It mounts `createApi`, that
package's published export, after `boot` and `connect` from
`@werunfoundry/core`." The check that reads a hosted entry allowlists the
specifier `@werunfoundry/api`, not the symbol `createApi`. The prose names
one export; the guard does not.

The kernel verifies the caller on each published surface. `createApi`
compares the `Authorization` bearer to the instance's token inside the
package (`api/server.ts`, the handler returned by `createApi`: hashed
comparison, then `401` with `"the instance's token is required"`). The
file's own rule states it: "A bearer token compared in constant time. It
says the caller holds it — not who acts." The measurement of 14 December
saw `GET /v1/health` answer that `401` from the kernel. `createMcp` does
the same comparison (`api/mcp.ts`, before any tool runs). The entry passes
the token in; it does not perform the comparison, and it does not decide
who may enter.

The bearer is structurally shared. The connector's API-key mode states it:
"Every org member uses this one key and gets its access. No one signs in."
The client transmits no identity. That is not an implementation to tighten;
it is how this kind of caller reaches the surface.

An instance that mounts a second published surface — read-only, over
Streamable HTTP — does not decide more than an entry that mounts
`createApi`. Each surface compares a shared bearer; neither receives who
acted.

## Decided

**A host may mount more than one published surface.** Each surface comes
from the kernel.

**The kernel verifies a shared bearer.** A shared bearer is not an
identity: it says the caller holds it, not who acts. The kernel does not
receive an identity and does not invent one. The entry mounts; it does not
decide who may enter.

**The rule is that the entry does not decide.** 0084's sentence that the
entry mounts `createApi` named the only published surface then. A second
surface that reaches a domain only through the same package, and that
decides nothing the first did not, is the same rule applied twice.

**Writing stays elsewhere.** Opening a person's act, or any write that
needs an identity stronger than a shared bearer, is not decided here. B2
stays separate.

## Not decided here

**OAuth, an authorization server, or RFC 9728 discovery.** ChatGPT would
require them; Claude would not. OAuth would bring a real identity, and
identity is decided in B2 before it is built. Explicitly out of scope.

**Which surfaces an instance mounts.** The host chooses. Nothing here adds
a file under `api/`.

## Rules out

- Reading 0084 as "the entry may mount only `createApi`". The constraint
  is that the entry does not decide, not that the package may export only
  one symbol.
- Treating a shared bearer as an identity, or putting a person's identity
  inside a published surface.
- Treating a second surface as leave to open writing, or a person's act,
  over a token.

## Would reverse it

A surface that needs to know who called — that turns a shared bearer into
an identity, or invents one. Or a surface that decides — that reaches a
domain's `runtime/` other than through the package, or invents a second
way to.

## Not built yet

- The hosted entry under `api/` that mounts the second surface.
- The line `"@werunfoundry/api/mcp"` in the hosted-entry allowlist: that
  line is the machine form of this decision and lands after it.
