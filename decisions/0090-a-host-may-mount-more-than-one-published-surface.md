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

An instance that mounts a second published surface — read-only, over
Streamable HTTP, with no token and no identity inside the kernel — does not
decide more than an entry that mounts `createApi`. The host holds the
guard. The kernel does not know who called.

## Decided

**A host may mount more than one published surface.** Each surface comes
from the kernel. The host verifies the caller. The kernel does not receive
an identity and does not invent one.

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
- Putting the guard, or an identity, inside a published surface. The host
  holds both.
- Treating a second surface as leave to open writing, or a person's act,
  over a token.

## Would reverse it

A host that cannot verify a caller without the kernel knowing who it is.
Or a surface that decides — that reaches a domain's `runtime/` other than
through the package, or invents a second way to.

## Not built yet

- The hosted entry under `api/` that mounts the second surface.
- The line `"@werunfoundry/api/mcp"` in the hosted-entry allowlist: that
  line is the machine form of this decision and lands after it.
