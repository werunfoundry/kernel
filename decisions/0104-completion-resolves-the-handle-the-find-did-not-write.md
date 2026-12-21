# 0104 — Completion resolves the handle the find did not write

Completes [0101](0101-completing-submits-then-collects.md):
submit still posts one job per member still included. When the find
wrote no handle, submit first resolves that handle, for those same
members, one by one. Each resolved handle is committed per member
before the enrichment POST. The ceiling stays a count of members to
submit.

Completes [0103](0103-finding-spends-a-rehearsal-does-not-and-the-host-names-the-bound.md):
0103, *Decided*, "`spent` sums find and completion." `spent` now names
resolution as a third post, apart from both. A rehearsal of submit
announces the resolutions it would make, and what they would cost.

rests on [0013](0013-an-identity-is-a-set-of-keys.md),
[0030](0030-sources-in-sequence-by-what-they-find.md) and
[0100](0100-a-working-set-is-selection-before-the-seal.md).
0013's keys stay declared by the domain. 0030's find and completion
stay two contracts. 0100's working set stays the cut between them.

## What was found

On `main` at `edb14d7`.

The bound people source returns a profile id and a profile URL, and no
handle. On 21 December, 55 live results: none carried a handle; 55 of
55 URLs held, in the path, the other identifier the same result also
returned. That identifier is not a handle. Deriving one from the URL
would write it as `social_profile_handle`. Completion needs the handle:
the enrichment source is asked by a profile URL built from it, and a
wrong handle completes the wrong person, paid.

The people source still bound today returns the handle. A find that
already wrote one needs no resolution.

0101 split submit and collect. The two acts can sit days apart. The
identifier the find wrote can change spelling in that gap. A resolution
that fails must not invent a handle, and must not search again.

Resolution is limited to ten a minute. Twenty-five members take two
minutes and a half. 0101 exists because a synchronous wait in that
window killed the function and left a run unfinished.

## Decided

**The find writes the keys the source attested, and no handle it did
not.** The profile id stays `social_profile_id`, immutable, the key
two identities are matched on. The identifier completion will resolve
is a new person key: networked, mutable, evidence, never that match
key. The same profile can carry two spellings of it. `relations`
declares the kind. A find that already holds a handle still writes it.
A working set already made is not rewritten.

**Submit resolves the handle, for the members it would POST.** Only
members still included, not yet collected, with no job id on record,
and with no handle. One resolution each. A member already holding a
handle is submitted as today. A dry submit resolves nothing. Collect
resolves nothing. The find does not resolve: 0103's planned bill stays
one search per company, the page billed whole, calculable before the
first search.

**A rehearsal of submit announces the resolutions it would make.**
0103, *Decided*: a rehearsal announces what the live pass would cost.
A dry submit that says it would POST N jobs, and does not say it would
resolve N handles at one credit each, under-declares the live cost by
those N credits. That is the false sentence 0103 took out of 0031.
A dry submit resolves nothing. It names how many members it would
resolve, and what that would cost, from the people source's declared
resolution cost.

**Each resolved handle is written and committed per member, before
the enrichment POST.** The handle is not kept in memory until the
POST. A submit killed at the twentieth resolution of twenty-five
resumes, skips the members already resolved, and does not pay for
them again. Had the handle been kept in memory until the POST, a
death at the twentieth resolution would pay for the first twenty a
second time. The same form as 0101's ledger: the write is committed
alone, before the next paid act.

**`remainingToSubmit` accounts for members already resolved.** A
second submit POSTs members still to ask. It does not resolve again
a member whose handle is already on the ledger. The report says how
many members are still to submit, and how many of those still need
a resolution, so the operator knows whether calling again pays for
resolution.

**A resolution that fails is a refusal with its reason.** The member
stays not completed. Nothing approximate is written. The report counts
the refusal. Submit does not resolve that member again, and does not
search again. The same form as a POST that returns no id (0101,
*Decided*, "A POST that returns no id is not submitted again."): the
ledger of that refusal names the member and why. An identifier that
no longer resolves — the spelling changed between the find and the
submit, or the source no longer knows it — is that refusal.

**`surface.completeCeiling` does not count resolution.** The ceiling
is a door before the pass: submit refuses whole when the members it
would POST exceed it, naming both numbers (0101). Resolution touches
only those same members, one each. It is already bounded by that
door. Counting it apart would halve the effective ceiling for no
reason. Collect still spends nothing.

**`spent` names three posts: find, resolution, completion.** A spend
says what it spent (0103). Folding resolution into completion would
mix two costs, and the cost of a recorded contact would stop saying
which act billed. The summary keeps each as a count (0091).
`spentOnExcludedPeople` stays the completion cost of people then
excluded. A resolution of a member then refused is named with
resolution, not with completion.

## Rules out

- A find that resolves a handle, or that writes a handle derived from
  a URL.
- A resolution of every person the search returned, rather than of
  the members submit would POST.
- A handle written from a failed or partial resolution.
- A second resolution, or a new search, after a resolution refused.
- A dry submit that names the jobs it would POST and omits the
  resolutions it would make.
- A resolved handle kept in memory until the POST.
- A second resolution of a member whose handle is already committed.
- `remainingToSubmit` that does not say whether calling again pays
  for resolution.
- Counting resolution in `surface.completeCeiling`, or in
  `findCeiling`.
- `spent` that folds resolution into completion, or that omits it.
- Matching two identities on the new key, or treating it as immutable.
- Rewriting a working set already made.

## Would reverse it

A people source whose find returns the handle. Resolution would then
have nothing to do, and the new key would be unused. An enrichment
source asked by the profile id, or by the identifier the find already
wrote, would retire the need for a handle at completion; it would not
retire the three posts of `spent` for as long as resolution still
bills.

## Not decided here

Which action the people-source adapter calls. Which facets the binding
names. The spelling of the new kind in `domain.yaml`.

## Not built yet

The people-source switch that writes the new kind and no handle. Until
that switch, the find still writes the handle, and submit resolves
nothing.
