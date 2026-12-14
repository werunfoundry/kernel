# 0090 — A host may mount more than one published surface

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

For the surface that exists, the kernel verifies the caller. `createApi`
compares the `Authorization` bearer to the instance's token inside the
package (`api/server.ts`, the handler returned by `createApi`: hashed
comparison, then `401` with `"the instance's token is required"`). The
file's own rule states it: "A bearer token compared in constant time. It
says the caller holds it — not who acts." The measurement of 14 December
saw `GET /v1/health` answer that `401` from the kernel. The entry passes
the token in; it does not perform the comparison.

A second published surface may leave that check with the host instead.
`createMcp` takes no token and no identity (`api/mcp.ts`, the export's
contract). That is a different place for the same kind of check — a shared
bearer — not a second meaning of who called.

The bearer is structurally shared. The connector's API-key mode states it:
"Every org member uses this one key and gets its access. No one signs in."
The client transmits no identity. That is not an implementation to tighten;
it is how this kind of caller reaches the surface.

An instance that mounts that second surface — read-only, over Streamable
HTTP — does not decide more than an entry that mounts `createApi`. Either
surface may compare a shared bearer; neither receives who acted.

## Decided

**A host may mount more than one published surface.** Each surface comes
from the kernel.

**The kernel may verify a shared bearer.** A shared bearer is not an
identity: it says the caller holds it, not who acts. The host may hold the
same check instead; the kernel then does not see the token. In either
place, the kernel does not receive an identity and does not invent one.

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
