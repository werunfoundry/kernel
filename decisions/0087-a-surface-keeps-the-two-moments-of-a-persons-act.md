# 0087 — A surface keeps the two moments of a person's act

> Superseded in part by [0088](0088-the-retype-reproduces-the-shown-key-in-the-same-exchange.md):
> the retype reproduces the key just shown, the second giving stays in the
> exchange that opened the act, and a token that could say who acts is the
> reversal of doctrine 5.
>
> Superseded in part by [0093](0093-a-network-surface-is-attested-by-an-issuer-the-host-named.md):
> across a wire the kernel does not see a terminal, and the first moment is
> an attestation an issuer the host named has signed. The two moments stand.
> For an attested approval, attribution is that identity, and the refusal of
> `human` is lifted for that act alone.

Completes [0047](0047-a-persons-acts-are-commands-at-a-terminal.md).
The terminal and the retype are two moments. Another surface may carry
the act only by establishing both, each at its moment.

rests on [0040](0040-an-http-api-and-erasure-declared-per-domain.md).
A person's act through a token that cannot say who acts stays refused.
This decision does not move that act onto the API.

## What was found

On `main` at `68470c9`, a command that may write a person's act reads
`process.stdin.isTTY` before it resolves the subject. `kernel-stage` does
this before `namePerson` or `nameCompany`, and before `declareStage`. When
the subject is unknown, or the declaration already stands, nothing is
written, and the terminal was still required. The other commands that may
write do the same. A command that only reads does not: `kernel-acknowledge`
with `--list`, `kernel-erase` with `--plan`.

The retype is later, and only on the path that writes. The command shows
the subject it will act on, asks for that subject's key again, and calls
the verb only if the answer matches. `kernel-stage` compares the answer
with `named.label` and only then calls `declareStage`. `kernel-acknowledge`
and `kernel-attest-stop` put the key in the question itself and write only
on a match.

0047, *Decided*, "No flag skips either", follows the two clauses just
written. The first is "with no terminal, nothing is written". The second
is "the subject's key is typed again before anything is." Either is those
two conditions on the write. The first clause says what is written, not
that a check runs when nothing is. This decision does not amend the
sentence.

## Decided

**Two moments.** The terminal establishes that a person is there. It is
required of the command that may write, including when that command then
writes nothing. The retype establishes that the person knows the subject.
It is required only on the path that writes. The commands stay as they
are. A surface that is not a terminal may carry the same act by
establishing the same two moments, each at its time.

**At the request, the surface establishes that the exchange is attended.**
The kernel sees a terminal. The caller does not declare it. A surface
replaces that with an exchange it holds: the request it acts on is one a
person is in, and it is not a schedule, a queue, or a stored body sent
again. A field the caller sets does not establish it. That is a
declaration, and the terminal was not one. The instance's token does not
establish it either — 0040, *Decided*, "It says nothing about who." A
surface that cannot tell an attended request from one that is not does
not open the act. It does not resolve the subject, and it does not write.

**At the write, the surface establishes that the person knows the
subject.** The subject has been shown. The person gives that subject's key
again, and the surface compares it to the key it will act on, as the
commands do. The write happens only on a match. An assent that does not
carry the key is not this moment. The key as first given, in the request,
is not this moment either: that giving names the subject, and the second
giving comes after the subject is known.

**One moment without the other abandons what the missing one establishes.**

- An attended request, and no second giving. A person is there, and has
  not been shown to know the subject. The surface may resolve and show. It
  does not write. It has abandoned the subject.
- A second giving, and no attended request. A key can match inside a body
  nobody is present for. The surface does not open the act. It has
  abandoned the presence. It does not resolve, and it does not write.

**The actor stays the string given.** Doctrine 5 is titled "Attribution
without authentication". It says there are no users, no sessions, no
roles, and that nothing here consumes a browser session. It says every
row that records an action carries `actorType`, `actorId` and `runId`. It
says "who is logged in" is not a question this system asks. It does not
say the three columns are declared. 0047 does: `--by` is written as given,
and checked against no register.

An authenticated identity would answer who is logged in. Doctrine 5 does
not ask that, so the identity does not replace `--by` and is not added
beside it. `actorId` has no source but the string the person gives, and
there is no column beside the three. A verified actor remains the
question 0040 left open. This decision does not settle it, and it does
not rewrite doctrine 5.

**The API's refusal of a person stays, on 0040's ground.** 0040, *Rules
out*, "A person's act carried out through a token that cannot say who
acts." The API has one token for the instance. `actorOf` refuses
`actorType: human`. This decision does not lift that refusal, and it adds
no ground. The two moments are not what that refusal checks. A token that
could say who acts is the question 0040 left open. Distance is not the
refusal.

## Rules out

- Opening a person's act on a surface that cannot tell an attended request
  from one that is not.
- Writing it without the second giving of the subject's key, after the
  subject was shown.
- Taking the instance token, or a field the caller sets, as the presence.
- Taking an assent, or the key as first given, as knowledge of the subject.
- An authenticated identity in place of `--by`, or beside the three
  columns.
- Lifting the API's refusal of `human`.

## Would reverse it

Doctrine 5 rewritten so that who is logged in is a question this system
asks. An authenticated identity can then fill `actorId`, and the decision
that does it is the one 0040 left open.

A surface the kernel observes as it observes a terminal. The surface
would then no longer establish the first moment itself.

## Not built yet

On `main` at `68470c9` the commands are unchanged, no surface establishes
either moment, and `actorOf` still refuses `human`. Nothing here adds a
route, or a file an instance would load.
