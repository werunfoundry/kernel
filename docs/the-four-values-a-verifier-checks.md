# The four values a verifier checks

The annex
[0093](../decisions/0093-a-network-surface-is-attested-by-an-issuer-the-host-named.md)
names. It is not a decision. 0093 already decided that an attested approval
writes `actorId` from the identity the issuer signed.
[0074](../decisions/0074-an-acknowledgement-run-records-whether-it-wrote.md)
requires a decision when a new caller writes a fact the core stores, and
[0091](../decisions/0091-a-run-keeps-a-summary-of-counts.md)
is that decision for a column `Finish` gains. `actorId` already exists.
This annex adds no column and no fact. The four values are the
configuration the host names. The verifier checks a token against them
and returns claims. The host translates those claims into the actor 0093
already named.

## The four

Nothing else is configured.

**Issuer.** The host names the issuer. The verifier accepts a token whose
`iss` is that value.

**Audience.** The host names the audience. The verifier accepts a token
whose `aud` is that value.

**JWKS.** The host names where the signing keys are read. That place is
the one the issuer's discovery document publishes. The verifier checks the
signature against the keys it reads there. It embeds no key.

**Scopes.** The host names the scopes the token must carry for this act.
The verifier accepts a token that carries them. A scope is not a right, a
role, or a verb.

The kernel names no provider. The values are the host's. Two hosts name
different issuers. The code that checks the four does not change between
them.

## What is checked, and what comes back

The verifier checks the signature against the JWKS, the issuer, the
audience, the expiration, and the scopes. A token whose `exp` has passed
is refused. Expiration is a check on the token. It is not a value the
host names.

What comes back is the claims that passed. The host translates them. The
identity written as `actorId` is that translation, which is the write
0093 already decided. A claim the verifier did not check is not among
what comes back.

## The algorithm

Verifying the signature means accepting only the algorithms the issuer's
discovery document declares, and never `none`.

This belongs in the document. Left to the code alone, it is an
implementation choice a verifier can skip and still report a signature.
Two tokens then pass. One declares `alg: none`. One was signed RS256 and
is presented as HS256, the public key used as the secret. A signature
accepted that way is not a signature verified.

## Reading the keys

Reading the JWKS is a call to the issuer. Verifying a token is offline.
The two calls are different.

Fetching the keys is occasional, and what it returns can be remembered.
It tells the verifier which keys may sign. It does not ask, of the token
in hand, what that token means. Asking that of every token is the call
the kernel refuses: the meaning is in the claims, checked against keys
already read.

The verifier tolerates an issuer rotating its signing keys with no change
to the configuration. The four values stay as they are when a key changes.
A verifier that reads the JWKS once and never reads it again breaks at
that rotation, silently, and long after the rotation.

## When the issuer sets no audience

When the token carries no audience, two fallbacks apply, in this order.

The first is the scope the host named for this act. A token that carries
it passes on that scope.

The second is the issuer alone. It is reached when the token carries
neither an audience nor that scope, and it is the check only when the
host has named it as the check. A configuration that omits the audience
and the scope refuses the token. Omitting them does not mean the issuer
alone.

The danger of the issuer alone does not show. Any application later
registered with the same issuer can obtain a token this verifier accepts,
and the surface opens without a decision. Nothing in the four values
records that a second application appeared.

This fallback falls as soon as the host names an audience or the scope of
this act. Those are checked first, and the issuer alone is then not a way
through.

## The token

The kernel requires a token it can verify offline: a signature over
claims, checked against keys already read. It does not ask the issuer,
token by token, what the token means.

An issuer of opaque tokens needs a fifth value: where to ask what the
token means. The four values do not say it. One issuer would need that
value and another would not. That is the abstraction leaking, and the
witness below no longer holds.

## The witness, when it is built

Changing the issuer changes only this configuration. The witness is two
fake issuers, the same code, and both pass. A fifth value that one issuer
needs and the other does not is the abstraction leaking: the code has
learned a provider, and the witness no longer holds.

## Not this document

- The verifier's code.
- Protected-resource metadata.
- The approve tool.
- Which provider. The host names the issuer. This document chooses none
  and names none.

## Not built yet

No verifier reads these four. The witness is not run.
