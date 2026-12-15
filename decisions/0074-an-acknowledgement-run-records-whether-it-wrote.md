# 0074 — An acknowledgement run records whether it wrote

> Completed by [0091](0091-a-run-keeps-a-summary-of-counts.md): `Finish`
> stores a second caller-named fact that is not `status` and not `error` —
> a `summary` of counts — under the same rule that core does not read it.

Completes [0034](0034-an-uncovered-customer-is-acknowledged-by-a-person.md),
whose acknowledgement is a person's act in its own run, with the fact the
run does not record: whether the write happened.

## What was found

On `main` at `cd7ba83`.

`acknowledge` inserts one row and finishes the run `succeeded` whether or
not the insert returned a row. The same is true of `withdraw`. The boolean
the function returns is what the terminal prints. It is not on the run.

`core.run` keeps a status and an error. `Finish` says the detail belongs
in logs, not in a column. A run that wrote and a run that wrote nothing are
both `succeeded`, and neither has an error: a second acknowledgement is not
a failure. The standing row of `protection_acknowledgement` names the run
that inserted it (`run_id`), and the partial unique index keeps that row.
A later run of the same name is distinguishable only by not being that id.
That is an absence, not a record that the run wrote nothing, and the note
the later run carried is not in the registry. The kernel rests a proof on
the registry. The console is not one.

## Decided

**`Finish` takes an optional `wrote` (`boolean`).** The caller passes it.
Core stores it and does not read it: no process key, no meaning, no branch.
Omitted, the column stays null. Null means the run declared nothing, which
is true of every run that does not pass the argument, not a third outcome
of these two.

**What `wrote` means is the caller's, and this decision states it for two.**
`acknowledge` passes `true` when the insert returned a row — a row was
inserted — and `false` when it returned none. `withdraw` passes `true` when
the update returned a row — a standing row was withdrawn — and `false` when
it returned none. A third caller will mean something else by the same
column. It passes the argument only in a decision that says what its `true`
and its `false` are. Until that decision, only these two pass it.

**`status` stays `succeeded` for both.** `error` stays unset. `wrote` is
not a sentence and not the note. The sentence in `Finish` — the detail
belongs in logs, not in a column — still holds for prose. It does not hold
for this boolean: `status` cannot say it, and a log is not the registry.

**A run that writes nothing does not keep its note.** The note that governs
is the `note` of the standing row, the one whose `withdrawn_at` is null.
There is not a second note beside it. Replacing a note is a withdrawal and
then a new acknowledgement, which [0034](0034-an-uncovered-customer-is-acknowledged-by-a-person.md)
already keeps: a withdrawn row stays, and it does not govern.

## Not built yet

On `main` at `cd7ba83`, `Finish` takes no `wrote`, and `core.run` has no
such column. Both finishes record only `succeeded`. The discard of a second
note is already what the insert does (`onConflictDoNothing`); the record
that it happened is not.

## Rules out

- Reading the terminal, or the absence of a row, as the proof that a run
  wrote or did not.
- Putting that proof in `error`, or storing the refused note anywhere.
- Two notes for one name, one of which governs.
- Core deciding what `wrote` means, or naming either caller inside core.
- Reading null as "not one of these two" rather than "this run declared
  nothing".

## Would reverse it

A run model in which `succeeded` itself means "the write landed", and a
deliberate no-op is a different status. That would change every command
that finishes `succeeded` when nothing changed, not only these two.
