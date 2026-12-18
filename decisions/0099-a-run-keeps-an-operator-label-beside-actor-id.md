# 0099 — A run keeps an operator label beside actorId

Supersedes in part [0093](0093-a-network-surface-is-attested-by-an-issuer-the-host-named.md):
0093, *Decided*: "There is still no user, no session, no role, and no column
beside the three." Attribution remains `actorType`, `actorId`, and `runId`
on the action. This decision adds a label beside `actorId` on the run row —
not a fourth attribution key, and not a member register.

rests on [0091](0091-a-run-keeps-a-summary-of-counts.md),
[0049](0049-erasure-reaches-a-person-by-keys-and-says-what-it-does-not.md)
and [0095](0095-an-attestation-does-not-carry-the-subjects-key.md).
0091 is the lineage: a column on `core.run` that core stores and does not
read. 0049 erases a prospect by keys. It does not reach an operator label.
0095 keeps the subject's key out of the attestation; the claim this
decision reads is the operator's, not the subject's.

## What was found

On `main` at the commit that shipped attested surface acts, `actorId` is the
verified `sub`. That is stable and right under 0093. A person reading thirty
approvals sees opaque issuer ids and must open the issuer to know who acted.

The annex on the four values returns only claims the verifier checked. The
host may name `email` among the scopes. When it does, a token that omits a
non-empty `email` claim is not verified — the same gesture as `sub`. When
the host does not name that scope, the claim is not checked and does not
come back.

## Decided

**`core.run` gains a column `actor_label` (`text`, nullable).** `openRun`
takes an optional label. Attested acts pass the verified `email` claim when
the host named that scope and the token carried it. Omitted, the column
stays null — true of every cron or terminal run, and of every attested act
whose host did not require `email`.

**`actorId` stays the `sub`.** The label is not an identity, not a join key,
and not uniqueness. No foreign key, no index that serves a lookup by label,
no rewrite when the issuer later changes the address. The string at the
moment of the act is what the audit keeps.

**Erasure does not touch it.** 0049 reaches a person by prospect keys. An
operator label that happens to equal a prospect address is not that person.
Putting the label to null when an operator leaves is not this decision.

**Doctrine §5 keeps its question.** "Who is logged in" is still not asked.
The label is a copy for a human reading the run log, beside the `sub` that
attribution already carries.

## Rules out

- Filling `actor_label` from the request body, from `--by`, or from anything
  the verifier did not return.
- Treating the label as a fourth attribution column on action rows, or as a
  member register.
- Joining `actor_label` to `relations.person.email`, or cascading erasure
  onto it.
- Requiring every host to name the `email` scope, or every run to carry a
  label.

## Would reverse it

A model in which the run row stays `actorType` and `actorId` only, and a
readable operator name is looked up live from the issuer — or in which
attribution itself moves to the email.
