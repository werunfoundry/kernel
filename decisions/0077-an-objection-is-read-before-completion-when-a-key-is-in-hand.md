# 0077 — An objection is read before completion when a key is in hand

Supersedes in part [0055](0055-one-passage-reaches-a-person.md), section 3,
the sentence that sourcing's and drafting's reads spare a payment or a
draft, for a sourcing completion: it is spared only when a comparable key
is already in hand.

## What was found

On `main` at `cd7ba83`. The header of
`domains/acquisition/runtime/source.ts` states the order, and the reason
it gives is bounded: a person found by a people source usually has no
address, so before completion the checks would run and conclude nothing.
Completion is step 4. The person pass, including the objection, is step 5.

The completion is asked at `completeInSequence`. The objection is read
after that call returns, at `readObjection`. The comment on that read says
it spares a payment and never stands in for the read at contact. The
completion has already been asked, including when the identity already
carried a key.

That second case is not the header's. An address the people source already
gave is asked of protection before any payment: `protection.person` on the
identity in hand, and a hit excludes the person with `completeInSequence`
never called. The objection on that same identity is not asked there. It
is asked after the spend, on the identity completion returned.

[0055](0055-one-passage-reaches-a-person.md), section 3, says sourcing's
and drafting's reads spare a payment or a draft, and never stand in for
the passage's. Drafting reads the objection before it composes. That half
stands. The sourcing half is not true of every completion.

The thing at stake is not the spend. A completion handles the person's
data. Reading the objection only after it means the run kept handling the
data of someone who had already objected.

## Decided

**A comparable key is a non-blank key already on the identity the people
source returned**: one `readObjection` would hand to the fingerprinter.
Where the identity has one, the objection is read on that identity before
`completeInSequence`, the same place `protection.person` already is.

The answers are the ones the later read already has. `objected` excludes
the person and the completion is not called. `cannot_answer` that stops
stops the run. `cannot_answer` that does not stop excludes the person as
unreachable and the completion is not called. No objection, and the
completion proceeds.

**Where the identity has no such key, the completion is asked first and
the objection is read after, as it is today.** There is nothing to compare
before. The header's "usually" is this case, and only this case.

**The read after completion stays, on the identity completion returned.**
That identity may carry a key the first read did not. Neither read stands
in for the read at contact, and that half of the comment stands. The half
that says the read spares a payment is true only of the read that ran
before the completion.

**Moving the read that already has a key back to after the completion
reverses this decision.** So does reading the objection before the
completion when the identity has no comparable key: that read would
conclude nothing, which is the header's case, and it is not a second
precaution.

## Not built yet

On `main` at `cd7ba83`, `readObjection` is called only after
`completeInSequence` returns. `protection.person` on the identity in hand
is already before that call.

## Rules out

- One order for both cases.
- Treating the order as an oversight a refactor may invert without saying
  it reverses this decision.
- Reading 0055's sentence about a sourcing read as true of every
  completion.
- Justifying the split by what it costs. The completion is refused, when
  it can be, because it would keep handling the data of a person who has
  objected.

## Would reverse it

A people source that always yields a comparable key, together with a
decision that the objection is always read before the completion. The case
with a key in hand is already that read. The case without one is what
would change.
