# 0092 — Constituting a list is not a person's act

> Completed by [0093](0093-a-network-surface-is-attested-by-an-issuer-the-host-named.md):
> approval still gives the address again. On a network surface that giving
> is deliberation inside the attestation, and attribution is the verified
> identity. A list from a hand file is not decided there.

Supersedes in part [0047](0047-a-persons-acts-are-commands-at-a-terminal.md):
constituting a list ceases to require a person at a terminal. The list's
provenance — a run's result or a file, never a live query — stands. Stage,
relationship and decision stay as 0047 wrote them.

## What was found

On `main` at `687d373`.

0047, *Decided*, places `kernel-list` among four person's commands, and
says of the list: "The list is constituted in its own run, with the person
as actor". That is the rule. Beside it, the only reason given is about the
filter, not the actor: "The command reads no opt-out and no protection,
and filters nobody: a list filtered at constitution would read as cleared to
contact." That sentence explains why constitution does not filter. It does
not explain why the actor must be a person.

Earlier, [0037](0037-a-list-is-frozen-and-is-not-a-permission.md),
*Decided*, said: "A list is constituted by a run, attributed like every
other row: any actor may select". 0047 Completes 0037. It does not say it
narrows that sentence. The depot therefore holds a rule without its reason:
why the person, rather than any actor, must constitute. If a reason existed
in conversation, it is not in this folder. This decision fills that hole.
It does not refute a reason that was written and found wanting.

## Decided

**Constituting a list is not a person's act.** A scheduled run may
constitute and seal a list from a sourcing run's kept people, with
`cron` / `system`, without a terminal and without typing the list's key
again. The command that does it is still a command of the instance; it is
no longer one of 0047's four person's commands.

**Ownership of the selection moves from the set to the message.** Nobody
assumes the list as a whole. Each recipient is assumed one by one at
approval, when a person retypes that recipient's address. That is an
exchange of where responsibility sits, not a removal of responsibility.

The retype is not what [0027](0027-a-draft-waits-on-its-lane.md) decided.
0027's *Decided* says only that a human approves; the phrase "approved when
its address is typed again" sits in a *Built by* note that points at
[0047](0047-a-persons-acts-are-commands-at-a-terminal.md)'s form, and the
behaviour lives in `kernel-approve`. Nothing in this folder fixes that
ressaisie as a decision. **This decision makes it load-bearing:** without
it, ownership of the selection has nowhere to sit once constitution ceases
to be a person's act. Removing the retype would empty this decision
without superseding anything. **Where it stops being load-bearing is B2** —
the decision that will settle the form of approval (including whether the
address is retyped). Until B2 exists, nothing else may drop that retype;
B2 is the place that must take it on.

**What 0047 decided about provenance does not move.** A list is made from
a run's result or from a hand selection, never from a live query. A
scheduled sourcing run is a run: `--from-run` of its id is the same
provenance 0047 named. Constitution still reads no opt-out and no
protection, and filters nobody, for the reason 0047 gives — a list filtered
at constitution would read as cleared to contact. Consent and protection stay
evaluated at sending (0037; constraint 9).

**What else does not move.** `kernel-stage`, `kernel-relationship` and
`kernel-decide` remain person's acts at a terminal, with `--by` and the
key typed again. Approval's form does not change in this decision — B2
will decide it. Building a list from a hand file without a person is also
B2, and is not decided here.

## Not built yet

On `main` at `687d373`, `kernel-list` is still a person's command: it
requires a terminal and the key typed again, and records `cli` / `human`.
No scheduled constitution exists. No route is added.

## Rules out

- Treating constitution as leave to contact, or filtering consent or
  protection when the list is made.
- A list from a live query, or from a selection that is re-evaluated.
- Dropping approval's retype of the recipient's address, or reading a
  sealed list as someone having assumed each member.
- Moving stage, relationship or decision off the terminal in this
  decision.
- Claiming 0047 gave a reason for the person as actor that this decision
  overturns.

## Would reverse it

A written reason that constitution must be a person's act — for example
that someone must own an unfiltered set before any draft exists — restored
as a decision that cites this one. Or approval no longer retyping each
address outside B2: that change would empty this decision without anything
to supersede, because the retype was never decided elsewhere — only made
load-bearing here until B2 takes the form of approval.
