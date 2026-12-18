# 0093 — A network surface is attested by an issuer the host named

> Completed by [0094](0094-an-approval-names-the-text-it-covers.md): the
> approval's statement carries the text it covers. What the terminal made
> obvious, the call says.
>
> Superseded in part by [0095](0095-an-attestation-does-not-carry-the-subjects-key.md):
> the subject's key is given again in the statement the attestation covers,
> beside the verified identity. The attestation says who. It does not
> contain the key.
>
> Built by #196: the route `POST /v1/drafts/{id}/approve`, HTTP and MCP,
> opens its run with trigger `surface`, writes `human` from the verified
> `sub`, and compares the statement's subject key. Doctrine §5 was already
> amended by 0095; the channel is 0096.
>
> Superseded in part by [0098](0098-a-surface-may-start-what-stays-inside-and-names-what-leaves.md):
> approve is no longer the only person's verb on the surface. Five more
> open under the same attestation; sourcing live and enrolment that names
> only the list stay refused.
>
> Superseded in part by [0099](0099-a-run-keeps-an-operator-label-beside-actor-id.md):
> "no column beside the three" still holds for attribution on the action.
> The run row may keep a verified operator label beside `actorId`; that
> label is not a fourth attribution key.

Supersedes in part [0087](0087-a-surface-keeps-the-two-moments-of-a-persons-act.md).
The proof of an attended exchange, on a surface that is not a terminal, is no
longer that the kernel sees one. The two moments stand.

Completes [0092](0092-constituting-a-list-is-not-a-persons-act.md) and
[0040](0040-an-http-api-and-erasure-declared-per-domain.md).
0092 left the form of approval to this decision. 0040 left a verified actor
to the first decision that needed a person on the API; approve is that case.

Supersedes in part [0088](0088-the-retype-reproduces-the-shown-key-in-the-same-exchange.md).
The refusal of a person on the API is lifted for an attested approval. The
token 0088 parked is the attestation, not the instance bearer. The retype
and the exchange are unchanged.

## What was found

On `main` at `a583095`.

**"The kernel sees" cannot be met on a wire.** 0087, *Decided*, says: "The
kernel sees a terminal. The caller does not declare it." The seeing is a
property of the process. The kernel reads it itself. A network surface has
nothing of that kind to read. Whatever arrives was sent by the other end.
Checking it is possible. Seeing the person who produced it is not. This is
what forces the decision. 0087 allows another surface only by establishing
both moments. If the first moment's proof is a seeing no wire can provide,
no network surface can carry the act, and the sentence that allows one is
empty.

**Elicitation is the same fact, and it is not a broken mechanism.** The MCP
protocol can ask the client, inside the tool call, for a structured value
(`elicitation/create`, in `@modelcontextprotocol/sdk` 1.32.2, which this
repository pins). The value may be a free string, a single choice, several
choices, a boolean, or a number. There is no confirmation type. The assent
is the result's action, `accept`, `decline` or `cancel`, and on accept the
content the client returns. The protocol does not mandate any particular
interaction with a person. It says a server must not rely on a user identity
the client provides, because that identity can be forged. The content is
exposed to the client. A client that has not declared the capability fails
the call before it is sent. A client that returns `accept` has set `accept`.
Nothing in the result says a person produced it rather than the client. URL
mode returns consent to open an address, not the value given there, and
completion is a later notice. Recorded here so it is not re-opened. The
mechanism does what a wire can do. It asks, and it receives. It does not
show the kernel a terminal, and no later revision of the same shape will,
because the limit is the mediation, not the form of the question.

**The two moments were not the obstacle.** 0088 keeps the exchange as the unit
and the retype as the reproduction of the key just shown. Elicitation sits
inside one call, so the shape of the same exchange is available. The shape
is not the proof. A matching string shows that the string came back. It
does not show that a person reproduced it. An `accept` with no key is the
assent 0087 rules out: "An assent that does not carry the key is not this
moment."

## Decided

**The two moments stand.** An attended exchange, then the key given again
after the subject was shown. One without the other still abandons what the
missing one establishes, as 0087 decided. The terminal is unchanged. The
kernel still sees it, and a command that may write still requires it.

**On a network surface, the first moment is an attestation.** Signed by an
issuer the host named, verified by the kernel. The host names the issuer.
The request does not. The kernel checks the signature against that issuer.
A field the caller sets is still what 0087 refused: "A field the caller sets
does not establish it. That is a declaration, and the terminal was not one."
The signature is not that field. The caller cannot produce it unless they
hold the issuer's key, and they do not choose which issuer the kernel
trusts. The instance's token is not the attestation. 0040, *Decided*: "It
says nothing about who." The bearer still says nothing about who.

The attestation is given in the exchange that opened the act. 0088,
*Decided*, refuses a second giving that arrives outside that exchange,
including a stored body that carries the key. The signature does not move
that boundary.

**The retype stays, and on this surface it is deliberation only.** At a
terminal the same giving carries two things, because nothing else is there.
The person reproduces the key just shown. That is the deliberation, and
0088 says it does not establish knowledge held before the question. The
person at the keyboard is the actor, and `--by` is the string they give.
That is the attribution, which 0087 left as "The actor stays the string
given." A verified identity puts attribution somewhere else. `actorId` for
this act is the identity the issuer signed. It is not the key given again,
and it is not a `--by` the request declares.

The deliberation takes one form. The subject's key is given a second time,
inside the attestation, after the exchange has shown the subject. The
kernel compares it to the key it will act on, and writes only on a match.
The signature says who gave the key. The match says the statement is about
that subject. The kernel does not watch the person look. The second key is
still a value that arrived on the wire. What the match stops is an approval
whose statement never carried the subject. An assent that does not carry
the key does not write.

The retype does not fall. If it fell, the signature would be the only bar,
and a signature can cover an act whose subject was never in the statement.
Nothing else in the kernel would stop that approval. The issuer stands
behind the statement it signs. It does not stand in for a key the statement
does not contain.

On the terminal, both jobs remain. This decision does not change
`kernel-approve`. There is still no verified identity at a terminal, so the
string given is still the actor.

**0092's retype stays load-bearing.** The address is still given again, one
recipient at a time, which is where 0092 put ownership of the selection.
On this surface that giving is the deliberation inside the attestation.
Dropping it would still empty 0092. A list constituted from a hand file
without a person is the other thing 0092 left open, and it is not decided
here.

**The surface exposes approve, and no other verb.** Approve is the write
0092 made the place a recipient is assumed, and its subject is already
specified: one draft, shown whole, the address given again, as
`kernel-approve` does. The other person's acts each have their own subject
and their own key: dropping that draft, correcting it first, acknowledging,
declaring a state, recording a decision, erasing, staging, opting out,
attesting a stop. This decision does not specify those exchanges. A surface
that exposed them would be guessing the showing. They wait.

**0040's refusal of `human` is lifted for this act, and not for the token.**
What the refusal protected is the sentence 0040 wrote: "It says nothing
about who." Any caller holding the instance token can declare any actor, so
the API refuses `actorType: human`. An attestation the kernel has verified
says who. For approve, and only when that verification succeeded, the act
is written `human`, and `actorId` is the identity the attestation carries,
not a field of the request. The refusal stands for every other verb, and
for any request that carries only the instance token.

0088, *Decided*, parks a token that could say who acts: "Until that
decision, the token has no use." The sentence before names the use.
Doctrine 5 rewritten so that who is logged in is asked, and `actorId`
filled from that identity. This decision asks it for one act. The token
that then has a use is the attestation. The instance bearer is not that
token, and 0040's sentence about the bearer stands. There is still no
user, no session, no role, and no column beside the three.

## Not this decision

- **The code.** No verifier, no route, no change to a command, no change
  to the API's refusal as it stands in the source.
- **Which issuer.** The host names one. This decision chooses no provider
  and names none.
- **The annex on the four values the kernel checks.** It is not written
  here, and this decision does not list them. Until it exists, there is
  nothing to verify an attestation against.

## Not built yet

On `main` at `a583095` the commands are unchanged, the API still refuses
`human`, and no surface verifies an attestation. `DOCTRINE.md` section 5
is not amended. Its sentence that "who is logged in" is not a question
this system asks still stands in the file, and does not hold for the one
act this decision describes.

## Rules out

- Holding a network surface to "the kernel sees a terminal".
- Reading elicitation's `accept`, or any content the client returns, as
  the kernel having seen a person. The mechanism stands. That reading is
  what is refused.
- A field the caller sets, or the instance token, as the presence.
- An attestation whose signature the kernel did not verify, or whose
  issuer the request named.
- An approval whose attestation does not carry the subject's key again.
- Dropping the retype at the terminal, or reading the key given again on
  this surface as the attribution.
- `actorType: human` on a request that carries only the instance token.
- Any person's verb on the surface but approve.
- Constituting a list from a hand file, as though this decision allowed it.

## Would reverse it

A surface the kernel observes as it observes a terminal. The attestation
would then not be what establishes the first moment. 0087, *Would reverse
it*, already names that surface.

Or the second giving found unnecessary, because something other than the
key in the statement stops an approval of a subject that was never shown.
The signature is not that something.
