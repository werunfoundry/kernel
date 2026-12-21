# 0103 — Finding spends, a rehearsal does not search, and the host names the bound

> Completed by [0104](0104-completion-resolves-the-handle-the-find-did-not-write.md):
> `spent` names resolution apart from find and completion. A rehearsal
> of submit announces the resolutions it would make. The planned bill
> of a find stays one search per company.

Supersedes in part [0031](0031-the-sourcing-path-and-the-crm-as-exclusion.md):
0031, *Decided*, "its only paid step is completion." Finding people is a
paid step. The company pass still runs before any search credit is spent.

Supersedes in part [0100](0100-a-working-set-is-selection-before-the-seal.md):
0100 made `surface.completeCeiling` the bound on spend, and treated a find
as stopping before pay. Finding spends. The host names a second bound,
`findCeiling`, on billed search results. A rehearsal of a find does not
call the people source.

Completes [0098](0098-a-surface-may-start-what-stays-inside-and-names-what-leaves.md):
0098, *Decided*, "A rehearsal does not submit a paid completion and
records nobody," and "a surface does not spend." A surface still opens
`dryRun: true` only. The rehearsal it opens does not search. The
target-list reads of that rehearsal still bill the warehouse.

rests on [0091](0091-a-run-keeps-a-summary-of-counts.md),
[0043](0043-the-company-pass-asks-only-what-the-run-needs.md) and
[0030](0030-sources-in-sequence-by-what-they-find.md).
0091's summary stays counts. 0043's company pass stays one lazy pass,
bounded by what the run asks. 0030's `peopleAt` stays the find.

## What was found

On `main` after 0101.

`peopleAt` in the bound people-source adapter ignores `ctx.dryRun` and
calls the live search. A dry sourcing run, including the surface
rehearsal 0098 opened, searches and is billed. The test name "records
nobody, pays for nothing" is true of recording and of completion, and
false of the search. `--find` is documented "pay for nothing." The
source comment says a find is "not paid for."

`spent` sums completion costs only. `peopleAt` returns no cost. A live
find of 21 December billed twelve search credits; the run's `spent` did
not say so.

The live search bills one credit per result returned. Its page size is
read-only, defined by the endpoint. A caller cannot ask for fewer
results than that page. The adapter slices to `limit` after the call,
so asking for fewer than the page still bills the page. `--max-people`
bounds people taken, not results billed. `surface.completeCeiling` has
no equivalent for that bill.

A sourcing rehearsal also reads the protected set, the target list and
the CRM. Those reads are not free of every cost. On the bound instance,
dry-running the three target-list queries a sourcing run issues — the
protected set's age, the protected set, the candidates — processed
4,432, 20,583 and 52,286 bytes. A live read of those queries bills the
warehouse. The CRM reads records and writes nothing; it bills no
credit. Stopping the people search does not make a rehearsal free of
every bill. This decision names the warehouse bill. It does not repair
it.

The company pass stops as soon as enough companies have survived, and
the last batch may keep more than `companiesWanted`. The live find of
21 December asked for 13 and kept 19. The people loop searches every
company the pass kept.

The planned bill counts one search per company, each billed as one
full page. That holds only while `peoplePerCompany` does not exceed
the page the adapter declared. Above it, either the adapter paginates
and the planned bill undercounts, or it truncates and the run delivers
fewer people than asked, without saying so. Today the bound adapter
truncates: a host that names 25 while the adapter declares 10 asks
fifty people and receives thirty.

## Decided

**The people-source adapter declares the bill of one search.** Two
facts, on the bound adapter after compose, read and never asked: the
page one search bills at most, and the cost of one billed result. The
binding does not carry them: the page is defined by the endpoint the
adapter calls, and a number the instance copies will drift the day the
adapter changes action. There is no new method on `peopleAt`, and no
call. Switching the search action stays a change of adapter and of
binding. Declaring the page and the unit cost is the contract change
this decision makes, and every adapter that implements `people_source`
satisfies it. A source that bills no search credit declares a cost of
zero.

**A rehearsal does not call the people source.** Protection, the target
list and the CRM still run. The company pass still runs, lazy and
bounded by what the run asks (0043, §2, "The company pass is lazy, and
bounded by what the run asks"). The rehearsal reads the two declared
facts. It announces the companies the pass kept, the billed results
those companies would ask — one full page each — and that search cost.
It lists no person: listing them is the search. `spent` on a rehearsal
holds no search credit and no completion credit. The announced search
cost is not a spend. A dry find still makes no working set (0100). The
warehouse queries above still bill. The CRM still bills no credit.

**Finding spends, and the run says so.** A live `peopleAt` returns the
cost of the results it was billed for, as completion already does.
`spent` sums find and completion. `spentOnExcludedPeople` stays the
completion cost of people then excluded. The summary keeps the find
cost as a count (0091). A live find that billed and closed with an
empty `spent` is the lie this decision ends.

**`findCeiling` is a count of billed results, each search rounded up to
the page the adapter declared.** The host names it on the instance
manifest, never on `surface`: a surface does not find live. The call
has no field that raises it. Absent: a live find and a live full pass
refuse, including one recorded as `--scheduled`, naming that the
instance names no `findCeiling`. A dry `--scheduled` is a rehearsal:
it does not search, and the warehouse queries still bill.

The planned bill is what the run asks, not a guess at how many
companies the pass will keep. 0043 already bounds that pass by the run:
enough surviving companies is `companiesWanted` — `ceil(maxPeople /
peoplePerCompany)`, plus a quarter of that again, at least one. A live
run whose asked bound, `companiesWanted` times the declared page,
exceeds the ceiling refuses whole, naming both numbers, before the
company pass. After the company pass, and before the first search, the
companies kept are known. If those companies times the declared page
exceed the ceiling, the run refuses whole, naming both numbers. It does
not truncate. `--max-people` and `--per-company` cannot raise the
ceiling.

**The terminal is under `findCeiling`.** 0100 leaves the terminal free
of `surface.completeCeiling`: "The terminal is not under that ceiling:
the hand is there." A completion is asked person by person, and the
hand sees what it buys. A search bills a full page whatever was asked,
so a mistyped `--per-company` multiplies in silence, and the hand that
is present sees nothing. The two ceilings have the same form and
opposite rules on the terminal because the spends are not the same.
`surface.completeCeiling` stays the bound on completions (0100, 0101).

A ceiling that is not a multiple of the declared page still counts each
search as a full page.

**`peoplePerCompany` does not exceed the page the adapter declared.**
The planned bill counts one search per company. Boot refuses an
instance whose host value exceeds that page, naming both numbers,
before anything is served. A call that names `--per-company` or
`perCompany` past that page refuses the same way, before a run is
opened. Asking for fewer remains allowed: the page is still billed
whole. Several pages per company are another decision, and that
decision changes the formula.

**A working set already made is not rewritten.** A later find under this
decision does not reopen it.

## Rules out

- A rehearsal, from a terminal or a surface, that calls `peopleAt`.
- A rehearsal that lists the people a live find would write.
- A sentence that a rehearsal bills nothing, while the target-list
  queries still bill the warehouse.
- A quote asked of the people source at run time, a new method on
  `peopleAt` for that quote, or the page and the unit cost named on
  the binding.
- `spent` that omits what finding billed.
- `findCeiling` counted in pages, or in people taken, or in results
  after the adapter's slice.
- A planned bill that ignores the companies the last batch kept past
  `companiesWanted`.
- A live search whose page the caller can shrink below the page the
  adapter declared, used as the bound.
- A call, a surface body, or `--max-people` raising `findCeiling`.
- Truncating a live find to fit the ceiling.
- Leaving the terminal free of `findCeiling` by analogy with
  `surface.completeCeiling`.
- `peoplePerCompany`, or a call's `--per-company`, above the page the
  adapter declared.
- Several pages per company under the formula of one search per
  company.
- Editing 0031 or 0100 to repair the sentences this decision replaces.

## Would reverse it

A people source whose find is free, or whose page the caller can set to
the number of results asked, billed at that number. Either would retire
the rounding, and the first would retire `findCeiling`. A people source
that paginates, billed per page, would need another decision: the
formula would count pages, and `peoplePerCompany` could exceed one
page. A target list whose reads bill nothing would retire the warehouse
sentence; it would not retire the rest.

## Not decided here

Which action the people-source adapter calls. Which facets the binding
names. Which identity the binding names. Whether a rehearsal of the
target list should honour `dryRun` with the warehouse's own dry-run:
that mode bills no warehouse query and returns the bytes a live read
would process — the measurement above used it. The bound adapter
already uses that mode for `probe`; `freshness`, `candidates` and
`protectedAccounts` still run live queries. The next decision on the
warehouse bill starts from that remedy.
