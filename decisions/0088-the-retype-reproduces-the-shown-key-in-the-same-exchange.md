# 0088 — The retype reproduces the shown key, in the same exchange

> Superseded in part by [0093](0093-a-network-surface-is-attested-by-an-issuer-the-host-named.md):
> the refusal of a person on the API is lifted for an attested approval.
> The token parked here is that attestation, not the instance bearer. The
> retype and the exchange stand.

Supersedes in part [0087](0087-a-surface-keeps-the-two-moments-of-a-persons-act.md).
The retype does not establish that the person knew the subject. The second
giving is not secured by the opening request alone. A token that could say
who acts has no use short of the reversal of doctrine 5.

## What was found

On `main` at `c9b4099`, which merged `63921ad`, 0087 says three things
that do not hold together with the commands, or with its own reversal.

**The retype is said to establish knowledge.** *Decided*, "The retype
establishes that the person knows the subject", and again "At the write,
the surface establishes that the person knows the subject." Holding only
the first moment "has abandoned the subject." On `main` at `c9b4099` the
three commands put the key in the question and then ask for it.
`kernel-stage` prints `named.label` inside the question and compares the
answer to it. `kernel-acknowledge` puts the id in the question and
compares the answer to that whole string. `kernel-attest-stop` puts the
enrolment id in the question and compares the answer to it. The person
can read the key before typing it. The match shows they reproduced the
string in front of them.

**The stored body is refused at the opening only.** *Decided* says the
request that opens the act "is not a schedule, a queue, or a stored body
sent again." Nothing says where the second giving, which carries the key
by construction, has to arrive. A later body can carry the key and match.

The terminal has no gap of this kind. The same three commands read the
retype from the stdin they already required to be a terminal. There is
no second invocation a stored body could be.

**The token is left with nothing to do.** *Decided* says "A token that
could say who acts is the question 0040 left open", in the same section
that refuses to lift the API's refusal of a person and adds no ground.
*Would reverse it* already names the only place that token has a use:
doctrine 5 rewritten so that who is logged in is a question this system
asks, and an authenticated identity filling `actorId`.

**The reading of 0047 does not read.** *What was found* says "Either is
those two conditions on the write." "Either" is not given its antecedent
in a sentence a reader can follow. The two clauses are "with no terminal,
nothing is written" and "the subject's key is typed again before anything
is."

## Decided

**The retype reproduces the key just shown.** It does not establish that
the person knew the subject before the question. A surface shows the key,
takes it again, and writes only if the answer matches the key it showed.
A surface that asks for the key without showing it is not doing this. It
asks the person to produce a key they were not shown, which none of these
commands does.

**The exchange is the unit.** It is established when the act opens, as
0087 says. The second giving may be a later request. It cannot arrive
outside the exchange that opened the act. A stored body that carries the
key and arrives outside that exchange is not the second moment, even when
the key matches.

**A token that could say who acts is the reversal 0087 already names.**
Its use is doctrine 5 rewritten so that who is logged in is asked, and
`actorId` filled from that identity. Until that decision, the token has
no use. 0087's refusal of a person on the API stays, on 0040's ground,
and this decision does not add one.

**"No flag skips either" takes the two clauses before it.** Each is a
condition on a write: nothing is written without a terminal, and the key
is typed again before that write. The sentence does not require either
check when the command writes nothing. 0047 is not amended. 0087's
paragraph is not the reading.

## Rules out

- Calling the retype knowledge of the subject held before the key was
  shown.
- A second giving that arrives outside the exchange that opened the act,
  including a stored body that carries the key.
- Asking for the key without showing it, and calling that the retype.
- A use for a token that could say who acts, short of the reversal of
  doctrine 5.

## Would reverse it

Doctrine 5 rewritten so that who is logged in is a question this system
asks. That is the decision 0087, *Would reverse it*, already points at,
and the one 0040 left open.

## Not built yet

On `main` at `c9b4099` the commands are unchanged, and 0087's sentences
stand as written. The pointer under its title is the only change to that
file. Nothing here adds a route or a surface.
