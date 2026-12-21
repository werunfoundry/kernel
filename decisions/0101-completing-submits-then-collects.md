# 0101 — Completing submits, then collects

> Completed by [0104](0104-completion-resolves-the-handle-the-find-did-not-write.md):
> when the find wrote no handle, submit resolves it for the members it
> would POST, one each, and commits each handle before the enrichment
> POST. Resolution is not counted in `surface.completeCeiling`. An
> identifier that no longer resolves is a refusal with its reason.

Completes [0100](0100-a-working-set-is-selection-before-the-seal.md).
0100 made completing a second run that spends only for members still
included and not yet completed, in one pass that waits on the enrichment
source. A host that kills that pass leaves the run `running`, the members
unmarked, and a second call free to pay again. This decision splits the
pass: submit, then collect. The ceiling stays a count of completions.

rests on [0047](0047-a-persons-acts-are-commands-at-a-terminal.md),
[0087](0087-a-surface-keeps-the-two-moments-of-a-persons-act.md) and
[0030](0030-sources-in-sequence-by-what-they-find.md).
0047 and 0087 are the form of a person's act. 0030 already made finding
and completing two contracts; completing now is two runs of one contract.

## What was found

On `main` at `8396528`.

A live complete from a surface opens `acquisition.working_set.complete`,
then for each pending member waits on the enrichment source, and marks
the member only after that wait. The marks commit as they are written:
there is no transaction around the loop. A host that dies during the
wait never reaches a mark and never closes the run. The next complete
sees the same members and would submit again.

The job name the adapter sends is keyed on the run. A second run makes
a different name. The source cannot find a job by name. Recovery by
name is therefore impossible even if the first job exists.

The source is a job: a POST returns an id, and the answer is read later.
Waiting in the same invocation as the POST fights that model. The
function window is the wait, not the submit.

A thousand people is a thousand sequential POSTs. Submit can expire the
same way complete did. The design is already resumable — a second call
sees only the members with no identifier — and that has to be said, or
the operator sees a timeout and does not know whether to call again.

On the day this was written, one job of that killed complete was already
finished at the source, paid, and unknown to the kernel. Submit as first
written would POST that member again and buy what is already owned.

## Decided

**Completing is two acts.** Submit posts one job per member still
included, not yet collected, and with no job id on record; it writes
the ledger; it returns. Collect reads each recorded job and writes what
came back. Collect spends nothing. Collect is idempotent: a job already
read is not read as a new spend, and a member already collected is left
alone. Resume of a finished submit is collect.

**Submit is idempotent, and may take several calls.** A second submit
sees only the members that still have no identifier on record, and
posts those. It returns the number of members still left to submit.
A timeout is not a reason to start over: the operator calls submit
again until that number is zero. The ceiling is checked on what a call
would POST, not on how many calls the set needs.

**The ledger keeps the id the source returned.** The row is written
and committed before the POST, in its own transaction: that write
shares a transaction with nothing else. A row that shares a
transaction with the POST, or with any other write, is the bug of
today again — a kill rolls the row back with the wait, or leaves the
POST without the row. A row written before the POST says the job was
asked. It does not say the job exists, and it does not say what was
paid. After the POST returns, the row carries the source's job id.
Collect and any later submit of that member read that id and GET the
same job. They do not POST again.

**A POST that returns no id is not submitted again.** The ledger names
the member and that the id never came back. Collect cannot GET it. A
person reads the source's own record. A second POST is refused.

**A person adopts an orphan job.** When the source holds a job the
kernel does not know — the POST returned, the id never reached the
ledger — a person gives that job's id for that member. The ledger
takes the id. Collect then reads it. Submit does not POST that member.
The first real use of this act is the job the killed complete already
paid for. The id arrives on the wire, the form 0095 refused for the
subject's key. What makes it acceptable here is that collect reads with
the instance's key: the id can name only a job the instance already
owns.

**The job name is not the recovery key.** Storing the returned id is.
A name keyed on the set and the person would still be a name the source
cannot look up, and a name keyed on the run already cannot survive a
second run. The name may stay readable in the source's dashboard. It
is not how a later run finds the job.

**Collect interrogates by the stored id.** The enrichment source can
push a result to a URL the caller names. No instance serves that URL
today. Collect therefore GETs. A later inbound that writes the same
payload does not retire the GET: a missed push is still collected by
id.

**`surface.completeCeiling` stays a bound on spend.** Submit refuses
whole when the members it would POST exceed the ceiling, naming both
numbers. Collect is not under that ceiling. Raising the host's function
window does not raise the ceiling, and lowering the ceiling is not how
the window is respected.

**A spend refuses while a spend is open on the same object.** The
refusal names the run that is still open. Completing a working set is
one such spend; the object is the set. The same rule holds for any
later act that spends. A collect is not a spend and is not refused by
an open submit of the same set: it is how that submit is finished.

**An orphan run is closed by a person.** A run left `running` because
the host died is marked `abandoned`, with a reason, by a person's act
at a terminal or on a surface. `cancelled` does not fit: it affirms
that a person stopped the work, and here nobody stopped anything — the
host died, and the act claims nothing about the work. The act says
that nobody will finish that run. It says nothing about jobs at the
source: the ledger says what was asked, and collect reads those jobs.
Closing the record is not stopping work. This is not the stop 0072
left undecided: that stop is an experiment that is running as intended,
and what becomes of enrolments and approved drafts.

**`abandoned` is added by `ALTER TYPE … ADD VALUE`.** The new value is
not usable in the transaction that adds it. The migration that adds it
runs, and commits, before any deploy that writes `abandoned`.

## Rules out

- A complete that waits on the enrichment source inside the same
  invocation as the POST.
- A ledger that records only that a member was asked, without the job
  id the source returned.
- A ledger write that shares a transaction with the POST, or with any
  other write.
- Recovering a job by its name, including a name keyed on the run.
- A second POST for a member whose job id is on record, or whose POST
  returned no id.
- A submit of a member whose job a person has adopted.
- A surface ceiling used as the number of members one invocation can
  wait for, or as the number of submit calls a set may take.
- A submit that returns without saying how many members are still left
  to submit.
- A second spend on an object that already has a spend open.
- An orphan run closed by anything other than a person's act, an
  abandon that claims the source's jobs were cancelled, or an abandon
  written as `cancelled`.
- Treating the closing of an orphan run as the stop of an experiment.
- A deploy that writes `abandoned` before the migration that adds the
  value has committed.

## Would reverse it

An enrichment source whose complete is one synchronous call, short
enough for the host window, and whose answer is the only spend: submit
and collect could then be one run again. A source that finds a job by
a stable name could make the name a recovery key; the stored id would
still be kept.

## Not decided here

An inbound webhook from the enrichment source. The bound of a host
function window. Auto-migration, and the order of migrate then deploy
for anything other than the `abandoned` value above.

## Not built yet

An inbound webhook from the enrichment source.

Built: submit, collect, adopt, abandon; the ledger committed before the
POST; `abandoned` on `core.run_status`.
