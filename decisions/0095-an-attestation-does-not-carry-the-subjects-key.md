# 0095 — An attestation does not carry the subject's key

> Built by #196: the subject's key is in the statement (`subjectKey`),
> compared to `email ?? externalId`. The attestation returns the verified
> `sub` and does not carry the key. The approve route and MCP tool are
> built on this.

Supersedes in part [0093](0093-a-network-surface-is-attested-by-an-issuer-the-host-named.md).
The subject's key is given a second time in the statement the attestation
covers, beside the verified identity, after the exchange has shown the
subject. The attestation says who. It does not contain the key. The two
moments, the issuer the host named, and `actorId` as that identity stand
as 0093 decided them.

## What was found

On `main` at `4f9448a`.

**The requirement bought nothing.** 0093, *Decided*: "The retype stays, and
on this surface it is deliberation only." The same section: "The second
key is still a value that arrived on the wire." The signature already
says who gave the key. A value on the wire does not become a proof by
sitting inside the attestation, and the retype was already deliberation,
not the attribution. Requiring the key there added nothing either sentence
had not already given.

0093 found the same shape in 0087. *What was found*: "If the first
moment's proof is a seeing no wire can provide, no network surface can
carry the act, and the sentence that allows one is empty." The sentence
that required the key inside the attestation is empty in the same way.

**What made the emptiness visible.** An issuer does not sign a key the
caller chose. Three ordinary issuers were read. That refusal is how the
void showed. It is not what makes the requirement fall: an issuer willing
to sign the key would still be signing a value that arrived on the wire.

One composes its session token from a template over data it already holds.
The caller selects the template. It does not submit the address of this
draft.

One ignores a field the caller adds to the token request, unless an action
of its own copies that field into a claim. The copy proves the action
recopied the caller's bytes. Its session token has no place for the
address of this draft.

One signs a payload built from the user and the session. That function
does not receive the body of a later approval.

Whichever signs, the key reaches the signer only if someone sends it, and
the signature then proves that sending, which the request already proves.

**Two sentences are past, and they are not the same kind.**

The one this decision supersedes is the placement. 0093, *Decided*: "The
subject's key is given a second time, inside the attestation, after the
exchange has shown the subject." *0092's retype stays load-bearing* puts
that giving "inside the attestation." *Rules out* refuses "An approval
whose attestation does not carry the subject's key again." The "after the
exchange has shown the subject" stays. The place does not.

Read with the sentence after it, "The signature says who gave the key"
already splits the signature from the match: "The match says the statement
is about that subject." Read with the sentence after it, "The issuer
stands behind the statement it signs" already refuses the substitution:
"It does not stand in for a key the statement does not contain." Neither
pair places the key inside the attestation. Both stand.

The one this decision records is the annex. 0093, *Not this decision*:
"Until it exists, there is nothing to verify an attestation against." The
annex is
[The four values a verifier checks](../docs/the-four-values-a-verifier-checks.md).
On `main` at `4f9448a`, `createAttestation` in `api/attest.ts` verifies
those four and returns the claims. It does not read a subject's key.
0059 forbids rewriting the sentence, so it stays in 0093. This decision
records that it is past. It does not supersede it.

## Decided

**The key is in the statement, beside the verified identity.** It is given
a second time, after the exchange has shown the subject. The attestation
says who. It does not contain the key.

The kernel compares the key in the statement to the key it will act on,
and writes only on a match. The signature says who gave the key. The match
says the statement is about that subject. The kernel does not watch the
person look. The second key is still a value that arrived on the wire.
What the match stops is an approval whose statement never carried the
subject. An assent that does not carry the key does not write.

**The retype does not fall.** The comparison is what stops that approval.
If the retype fell, the signature would be the only bar, and a signature
can cover an act whose subject was never in the statement. Nothing else
in the kernel would stop it. The issuer stands behind the statement it
signs. It does not stand in for a key the statement does not contain.

**0092's retype stays load-bearing.** The address is given again, one
recipient at a time. On this surface that giving is the key in the
statement, and it is deliberation. Attribution is the verified identity.

**Doctrine 5 names who, and not a login.** "Who is logged in" is not a
question this system asks. An attested approval asks who acted, and the
answer is the identity the issuer signed. That is not a question about
who is logged in. Written into `DOCTRINE.md`, section 5, after the
sentence it qualifies. 0093 decided who, and its *Not built yet* says the
doctrine sentence does not hold for this act and that the file is not
amended. That note cannot take the sentences. They were already lost once,
on a branch that never merged. This decision is the occasion because it
says what the attestation says — who, and not the key — which is the line
those sentences draw.

**What else 0093 keeps.** The two moments. On a network surface the first
is an attestation the host's issuer signed, verified by the kernel, given
in the exchange that opened the act. `actorId` is the identity that issuer
signed. It is not the key given again, and it is not a `--by` the request
declares. The terminal is unchanged, and so is `kernel-approve`. What this
surface may write of a person's act is approve, and no other such verb.
A read is not that verb. For approve, and only when that verification
succeeded, the act is written `human`.

## Not decided here

The text the approval covers, the subject and the body.
[0094](0094-an-approval-names-the-text-it-covers.md) decides that. This
decision decides where the key is. Neither needs the other.

## Not this decision

- **Which issuer.** The host names one. This decision chooses no provider
  and names none.
- **The four values.** The annex lists them. This decision does not.

## Not built yet

On `main` at `4f9448a`, `createAttestation` verifies a token and returns
the claims it checked. The tools the MCP surface lists do not include
`approve`. The API still refuses `human`. Nothing compares a key in the
statement to the key the act will write. That comparison, and the route
0093 left unbuilt, are built on this decision.

## Rules out

- The subject's key given a second time inside the attestation.
- An approval whose statement does not carry the subject's key again.
- A key inside the signed claims, read as more than the request already
  proves. The attestation says who. It does not contain the key.
- Dropping the retype, on this surface or at the terminal.

## Would reverse it

The key inside the attestation found to prove something the value on the
wire does not, beyond who the signature already says and beyond the
deliberation the retype already is.

Or the second giving found unnecessary, because something other than the
key in the statement stops an approval of a subject that was never shown.
0093, *Would reverse it*, already names that something, and says the
signature is not it.
