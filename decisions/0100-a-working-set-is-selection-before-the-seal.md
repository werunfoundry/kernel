# 0100 — A working set is selection before the seal

> Completed by [0101](0101-completing-submits-then-collects.md):
> completing submits the paid jobs and returns; collecting reads them.
> Submit is idempotent and returns how many members remain to submit.
> The ceiling stays a bound on spend. A spend refuses while another spend
> is open on the same object. A person adopts an orphan job id; an orphan
> run is abandoned, not cancelled.
>
> Superseded in part by [0103](0103-finding-spends-a-rehearsal-does-not-and-the-host-names-the-bound.md):
> finding spends. The host names `findCeiling` on billed search results.
> A rehearsal of a find does not call the people source. The target-list
> reads of that rehearsal still bill the warehouse.

Supersedes in part [0098](0098-a-surface-may-start-what-stays-inside-and-names-what-leaves.md):
0098 refused every live spend from a surface. A surface may complete a
working set when the host named a ceiling of completions in the instance
manifest, and only up to that ceiling. The call has no field that raises it.
Finding live, and completing without a host ceiling, stay refused.

rests on [0043](0043-the-company-pass-asks-only-what-the-run-needs.md),
[0037](0037-a-list-is-frozen-and-is-not-a-permission.md),
[0030](0030-sources-in-sequence-by-what-they-find.md) and
[0047](0047-a-persons-acts-are-commands-at-a-terminal.md).
0043's company pass stays one lazy pass with a cursor. 0037's sealed list
is still never edited. 0030 already split finding people from completing
them as contracts; this decision splits them as two runs of one path.

## What was found

On `main` after 0098. `selectFromRun` takes every `kept` person of a live
sourcing run. There is no subset, no enrich-after, no filter before pay, and
no sub-list. Paying for people later set aside was the cost of one pass.

## Decided

**A working set is its own object**, with a key. It is not the sourcing run
dressed with operations: `sourcing_result` stays the observation of a pass,
append-only. The set points at `found` rows of a live find. Deleting the
find run under a set that cites it is refused (`restrict`).

**`kernel-source` without a flag is the full pass.** Company, people,
completion, person pass, in one run. `--scheduled` stays that path.

**`--find` stops before completion.** After the free exclusions already in
the path (duplicate, protected address already in hand), each person is
written `found`. Live, those rows become the members of the working set,
all `included`. Dry finds make no completable set. The company pass is
unchanged: lazy, cursor, no company rows when the CRM fails.

**The cursor advances because examining is a fact.** It is not the same
price as today: today examining ends in completion. With a find and a tight
filter, fifty companies can be examined and none completed. Coverage is not
lost: it is decided, and the set keeps why. Two usages, both keep the
trace:

- push every found person into the set, then filter after: set aside with a
  reason. The trace of what was rejected, and why, is itself the value;
- or apply the predicate at the door: non-matches are already set aside
  with the predicate's reason. They are in the set. They are not absent.

**`set_aside` without a readable reason is refused.** The reason is what
distinguishes a company set aside from a company lost: the cursor will not
bring it back, and the reason says that was meant. An empty reason, or a
person examined who is not a member of the set, is ruled out.

**The predicate is closed.** This domain evaluates named forms
(`titleContains`, `companyDomainIs`), never an expression the caller sends.
Applying it writes the same thing as a hand set-aside: status and reason.
At the seal, `relations.list.query` copies the set's key, the predicate,
the set-aside reasons, and the included ids. 0037 holds: the query is
provenance, not a permission re-read. No foreign key from `relations.list`
up to the set.

**`--complete` does not re-run the company pass.** It does not read
`examinedBefore`, does not advance the cursor, does not reopen the target
list. It spends only for members still `included` and not yet completed.
A blank find yields no set that can be completed.

**Completing spends.** A surface does not open a live find (0098 stands).
It may set aside, apply a predicate, and seal — those stay inside. It may
complete only when the host named `surface.completeCeiling` (a count of
completions) and the members still to complete do not exceed it. Absent the
ceiling: refuse that the instance names no completeCeiling. Over the
ceiling: refuse naming both numbers — how many remain, what the ceiling
is — and refuse the completion whole; it does not truncate. The same
check runs at a live find when the host named a ceiling: more included
than the ceiling keeps no set, so the operator learns before filtering.
The terminal is not under that ceiling for `--complete`: the hand is
there and names `--max-people`.

**Several seals from one set are the sub-lists.** A member already named by
a sealed list is not offered to the next seal. Removing someone from an
ongoing campaign remains abandoning their drafts. A sealed list is never
edited.

**`selectFromRun` stays.** The new path is: working set, filter, complete,
constitute from included members that have a `personId`.

## Rules out

- Using `sourcing_result` as an editable draft of membership.
- A find that skips the company pass, or a complete that re-runs it.
- `set_aside` without a readable reason, or a member examined who never
  entered the set.
- A surface that names how much to spend, or that opens a live find.
- Editing a sealed list to drop a member.
- Completing one set in several surface runs under a ceiling (paying for
  1000 of 1500, then the rest): the completion refuses whole when more
  members remain than the ceiling. Sub-lists are seals after completion,
  not a way to stage spend. A set larger than the ceiling is completed
  from a terminal, or found smaller.

## Would reverse it

A surface found able to name its own spend ceiling, or a find that must not
advance the cursor so that uncompleted companies return — either would
retire this decision's cut.
