# 0096 — A person's act on a network surface is reached as `surface`

Completes [0048](0048-a-runs-trigger-is-the-channel-its-command-says.md).

rests on [0093](0093-a-network-surface-is-attested-by-an-issuer-the-host-named.md)
and [0040](0040-an-http-api-and-erasure-declared-per-domain.md). 0093 already
decides that a network surface carries a person's act. 0040 already decides
that the instance bearer says nothing about who. This decision names the
channel that run records when that act opens a run.

## What was found

On `main` at `79d024d`.

0048, *Decided*: "The day a person acts through another surface, only a
trigger that names the surface tells the two apart." *Would reverse it*: "A
new surface does not reverse it: a person acting through an interface is a
new channel, named as one, not `manual`." The enum still holds `webhook`,
`cron`, `cli`, and `manual`. Nothing names a network surface.

0093, *Decided*: for approve, when a verified attestation succeeded, the act
is written `human`, and `actorId` is the identity the attestation carries.
It does not name `run.trigger`. `approveAsPerson` opens a run before it
approves, and it takes a `trigger`. Without a value that names the surface,
that call has nowhere to write the channel, and the route cannot open a run.

## Decided

**The value is `surface`.** A run of a person's act reached through a
network surface carries `trigger: surface`. The terminal stays `cli`.

**Why not `cli`.** 0048, *Decided*: "A run reached from a command line is
`cli`." A network surface is not a command line. Recording it as `cli`
would make the channel lie about how the run was reached.

**Why not `manual`.** 0048, *Decided*: "`manual` said 'a person did this',
which `actorType: human` already says, and said nothing about how the run
was reached." *Would reverse it* forbids naming a new surface as `manual`.
The value stays on past rows and has no writer for a new act.

**The value does not say who.** Attribution is `actorType` and `actorId`.
On this surface, `actorId` is the identity a verified attestation carries
(0093). The instance bearer still says nothing about who (0040). `surface`
is the channel. It is not a substitute for the attestation.

## Rules out

- Recording a person's act on a network surface as `cli` or as `manual`.
- Reading `trigger: surface` as who acted.
- Dropping `manual` from the enum to make room for this value.

## Would reverse it

A network surface found to be the same channel as the terminal, so that
`cli` already named it. Or a trigger found to carry intent rather than
channel, which is what 0048 already names as its reverse.
