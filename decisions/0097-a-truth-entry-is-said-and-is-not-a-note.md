# 0097 — A truth entry is said, and is not a note

> Built by #197: the entry form, validation, load of `*.entry.yaml`, and
> `composeEntries`. The ninety-day envelope warning stays off entries. The
> run warning, the readable experiment result, a command that adds an
> entry, and instance files remain in *Not built yet*.

## What was found

On `main` at `8921814`.

The instance's truths are one YAML document per claim (`TruthDoc`): a key, a
kind, an owner, a date last confirmed, an optional machine half, and optional
paths to prose (`notes`). `notes` is a map of names to markdown paths,
relative to the truths directory. Those paths have no author of their own and
no date of their own; they are edited in place. The envelope warns when
`validatedAt` is older than ninety days (`validateTruth`).

A case already confirmed: a product's machine half publishes operations that
enrich people and extract places, in immediate, deferred and repeated
execution, and those operations are not part of the public offer. An agent
that reads the machine half in good faith would put them in a message. No
derivation from that half produces the exclusion. Only a sentence someone
said does.

Nothing in the core holds that sentence. `TruthDoc.notes` is a path, not a
said sentence. The column `truths_cited` on a template is present and never
written. No table in the core would hold it either: an entry is deposited as
a file in the instance.

The result of an experiment is not readable on any surface today.
`listDecisions` returns the conclusion, who, and when — not the readings. No
route returns them. `readMetric` and `readByVariant` have no caller outside
their tests. So "if the experiments work, the truths work" cannot run yet.

## Decided

**An entry is not a note.** A note is a path on `TruthDoc`. An entry is said:
an author, a date, a text, and it is not rewritten. A correction is a new
entry that names the one it corrects. It is said, and not derived, because no
reading of a machine half, a metric or a model produces it.

**The three forms sit on the entry, in the core.** They say how the sentence
was said — interview, end-of-day finding, correction — not a market. The
core gains no table. The instance gains files under its truths directory.

**Two degradation regimes, and the gap is wanted.** The `TruthDoc` envelope
keeps the ninety-day warning. `validatedAt` is when someone last stood behind
the document; past that, nobody does, and the warning says so. An entry is
not confirmed. It was said, on a date, and time does not make it less said.
It degrades through the experiments that rest on it: `truthsCited` on the
template, present, never written. An entry never cited is not stale: it is
untried. It degrades when an experiment whose template cites it has a
recorded result that does not hold. The ninety-day warning does not fall,
and it does not extend to entries by silence.

**Who adds, and by what act.** A person, by depositing the file in the
instance under the truths directory. Not a table, not a surface verb (0093
opens only approve), not a command in this decision.

**Composition produces markdown the drafter reads.** It does not write the
message that is sent. The drafting command keeps copying the template. The
composition is what a person reads when they write, not the body that leaves.

## Not built yet

The warning that would write into the run: it waits on a readable experiment
result and on writing `truthsCited`. That reading on the surface. A command
that would add an entry. An instance that still has no entry file.

## Rules out

- Treating `TruthDoc.notes` as a said entry (author, date, immutable text).
- Deriving an exclusion, or any said sentence, from a machine half, a metric
  or a model.
- Extending the ninety-day envelope warning to entries by silence.
- Marking the draft, or refusing `propose`, because an entry is stale or
  untried — the draft is the text that leaves (0027); a health mark on it
  would be a second fact on that row.
- A core table for entries.
- A surface verb or a command, in this decision, that writes an entry.

## Would reverse it

A said exclusion found to be derivable from the machine half after all, so
that depositing a sentence was ceremony. Or an entry found to need the same
ninety-day confirmation as the envelope, so that time alone made it less
said.
