# 0091 — A run keeps a summary of counts

Completes [0074](0074-an-acknowledgement-run-records-whether-it-wrote.md):
`Finish` already stores a fact that is not `status` and not `error`, that
core does not read, and that the caller names. A summary of counts is the
same kind of fact, for every process that has one.

## What was found

On `main` at `687d373`.

A sourcing run's report carries aggregates the terminal prints:
`candidates`, `companyPass.*`, `peopleSearches`, `peopleTaken`,
`completions`, `avoided*`, `spent*`. `acquisition.sourcing_result` keeps
each subject and its outcome, so kept and excluded-by-reason can be
recounted after the fact. `candidates` cannot: it is the length of the
page the target list returned, and that number is written nowhere. The
survival rate that sizes a scheduled run is `kept / candidates`. Without
`candidates` on the run, a scheduled run — which under `--scheduled` no
longer prints per-person lines — cannot be read back for that rate. The
console is not the registry (0074, *What was found*).

`Finish` still says the detail belongs in logs, not in a column. 0074,
*Decided*, already opened that sentence for a boolean that `status` cannot
say. Counts that size the next run are the same kind of hole: not prose,
not an error, and not recoverable from the rows alone.

## Decided

**`core.run` gains a column `summary` (`jsonb`, nullable).** `Finish` takes
an optional `summary`. The caller passes it at close. Omitted, the column
stays null. Null means this run declared no summary — true of every run
that does not pass one, and of every run closed before this column
existed — not a third outcome.

**Counts only, by construction.** `Finish` accepts a JSON object whose
values are numbers, recursively — so `companyPass.examined` stays
expressible — and refuses anything else at the write. Constraining the
type is not interpreting the content: core still does not read `summary`,
names no process key inside it, and branches on nothing it holds. 0074
could leave `wrote` unpoliced because a boolean cannot carry a key;
`summary` is jsonb and `get_run` will return it, so this refusal is what
keeps a key from leaving through that column.

**What the object contains is the caller's.** Each runtime that finishes a
run may put the aggregates its report already computed. This decision does
not name those fields, does not require every process to pass a summary,
and does not invent a shared schema inside the object. A sourcing run that
passes `candidates` and `kept` so `kept / candidates` can be read back is
one use; an enrolment run that passes different counts is another. Until a
runtime passes the argument, its runs keep `summary` null.

**A failed or partial run may carry a summary.** The counts that were true
when the run stopped are the ones worth reading later — especially when
the stop is what one will size against. Closing without a summary when the
runtime had already computed one leaves the same hole this decision fills.

## Not built yet

`Finish` accepts `summary` and `core.run` has the column; both refuse a
non-counts shape at write. Sourcing still prints its aggregates and writes
none of them on the run. 0074's `wrote` remains as that decision's *Not
built yet* states; this decision does not build it.

## Rules out

- Reconstructing `candidates` from `sourcing_result`, or treating the
  terminal as the record of the funnel.
- Core interpreting the *meaning* of fields inside `summary`, or branching
  on them. Refusing a non-counts shape at write is a type constraint, not
  that reading.
- Storing a summary that is not an object of numbers: it is refused at
  the write, not stored and then deplored. A key, an address, or any
  personal identifier cannot sit in the column because a string value
  cannot pass the write.
- Requiring every process to pass a summary, or fixing one shape for all.
- Putting the funnel in `error`, or only in a log that scheduled runs thin
  out.

## Would reverse it

A model in which the run row stays status and error only, and sizing reads
a different table written beside the run — or in which `candidates` is
itself a first-class column with a fixed meaning for every process. Either
would retire `summary` as the place those counts live.
