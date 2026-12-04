# 0076 — What reaches a person is not one gate

Completes [0055](0055-one-passage-reaches-a-person.md): the passage is
still not built, and what holds in its place is not one gate.

Rests on [0070](0070-once-an-erasure-has-run-the-one-reader-holds-what-the-guard-held.md),
[0064](0064-one-verb-reaches-a-person-and-carries-the-message.md) and
[0067](0067-the-way-out-is-recorded-on-the-enrolment-after-the-body.md).

## What was found

On `main` at `cd7ba83`. [0055](0055-one-passage-reaches-a-person.md) says,
in its pointer, that the passage — `clear`, `reach`, the one reader, the
threshold held by code — is not built. The one reader is built. The
passage is not.

What stands instead, each on its own:

- **A text check on one call.** `scripts/check.mjs` watches the contact
  verb `enrol`, once, in `domains/acquisition/runtime/enrol.ts`, outside an
  adapter and a test. Its own comment says this holds the line until the
  passage holds it by type. The check sees a call of that method. It does
  not see a write.
- **`writeMessage`**, in `domains/relations/runtime/message.ts`. It reads
  the objection, the cap unless the cadence was judged ahead, that the
  experiment is running, and the lane. It inserts the message. Callers are
  not a second writer.
- **`recordTouch`**, in `domains/relations/runtime/record.ts`. It appends a
  touch, by the one `.insert(touch)`. It does not read the objection.
  Callers are not a second writer.
- **`enrolled` is written in two places, `suspended` in two.** `settleRow`
  in `enrol.ts` sets `enrolled`. `suspend` sets `enrolled` when a pending
  row is confirmed by its key, then `suspended`. `attest` sets `suspended`
  and never `enrolled`.
- **The way out** is the enrolment's own columns, written by the one
  `.update(enrolment).set(fact)` inside `recordWayOut` in `enrol.ts`, after
  the body, read back at the provider (0067). The word `wayOut` elsewhere —
  a step, a binding, an adapter — is not this write.

These are not one passage with a mark on its type. A description that
encloses the touch, the message and the enrolment's states in one such
gate describes a thing the code does not have.

## Decided

**The passage of 0055 is not built, and this decision does not build it.**
What holds is the list above, and each line guarantees only what it says.

**`scripts/check.mjs` pins that list, as four homes, and nothing is grouped
to make one rule.** The check is a text tripwire of the same kind as the
one on `enrol`: it sees a literal write, a comment is not one, a test is
not one, and a computed name is not seen. An adapter is not exempt. An
adapter implements the contact verb; it does not own these rows.

- A touch is inserted only by `recordTouch`, the one `.insert(touch)` in
  `domains/relations/runtime/record.ts`.
- A message is inserted only by `writeMessage`, the one `.insert(message)`
  in `domains/relations/runtime/message.ts`.
- `enrolment.state` is set to `enrolled` or `suspended` only in
  `domains/acquisition/runtime/enrol.ts`, `suspend.ts` and `attest.ts`.
  `pending` and `refused` are not this pin.
- The enrolment's way-out columns are written only by the update inside
  `recordWayOut`. The check does not watch the identifier `wayOut` wherever
  it is spelled.

A caller of `recordTouch` or of `writeMessage` is not a new writer. A new
writer is a production write outside its home. Adding one means changing
this list, and changing this list is a decision.

**The witness plants one literal write outside each home, in a file the
check reads, and the failure names this decision and that home.** The
counter-witness removes only that home's clause: the same plant is
accepted, and the other three homes still refuse their own. A refusal that
survives the removal is another rule, and the witness proved nothing.

## Not built yet

On `main` at `cd7ba83` the four homes are where the writes are, and
`scripts/check.mjs` does not pin them. Until the check exists, the list is
prose.

## Rules out

- Citing a single typed gate as the reason a later change is safe.
- Extending the text check on `enrol` by grouping these writes, so that the
  check appears to cover them.
- Reading 0055's passage as already standing because the text check on
  `enrol` exists.
- A pin that treats a caller of `recordTouch` or `writeMessage` as a second
  writer, or that treats every spelling of `wayOut` as the enrolment's
  columns.
- Adding a writer by editing the list in the same change as the write,
  with no decision that adds the home.

## Would reverse it

The passage 0055 describes, built, so that a write which reaches a person
cannot be represented outside it. Until that passage exists, a write
outside this list does not exist, and the check is what says so.
