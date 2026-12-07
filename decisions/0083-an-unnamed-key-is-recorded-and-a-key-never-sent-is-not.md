# 0083 — An unnamed key is recorded, and a key never sent is not

Rests on [0078](0078-the-kernel-attests-the-words-not-the-form.md) and [0079](0079-the-way-out-exists-twice-and-the-kernel-knows-one.md).
0079 is a key the response carried and the type did not name. 0078 is a
part the provider's record did not contain, measured from a mailbox.

rests on [0049](0049-erasure-reaches-a-person-by-keys-and-says-what-it-does-not.md).
A `core.event` payload carries the person's keys, and erasure does not
reach it. A value someone can test against an address is personal data.

## What was found

An adapter's client parses a payload and returns it as the type the
caller named. A key the type does not name is on that value until the
type is all a reader is given. Then it is gone.

Two reads already made, and the keys they carried were not on the type:

- `insert_unsubscribe_header`, on the campaign response the steps read
  and the status read both take (0079). The steps type names `sequences`.
  The status read names `status`.
- A subsequence's `status`, and its steps, on the response the withdrawal
  already reads (0080). The type names the id and the parent campaign.

The other direction was measured beside the record. The provider's record
of the send 0078 reads had no text part. The type names no body. An
absent part is not a key left over, so a comparison of keys would not
have shown it. What showed it was the mailbox, which the kernel does not
read.

A provider's payload also carries addresses and names. Keeping the value
under an unnamed key would put those in the registry. The name of the key
does not.

## Decided

**At the adapter's edge, when a payload arrives, its keys are compared
with the keys the type names. The names of the others are returned with
the typed value. The call does not fail.** The adapter does not write
them.

**The run writes the names, and that is where the record lives.** One row
in `core.untyped` when the set of names differs from the set last
recorded for this call, and no row when it does not. The call is the
adapter and the entry it was called at. Two calls do not share a last
set: different sets would otherwise write each other in turn, without
end. The row holds `run_id`, that adapter, that entry, and `names`.
`run_id` and `names` do not say which response carried them, and a name
such as `status` means nothing apart from the call that returned it. A
response that carries the same names for the same call writes nothing.
Core stores the names and does not interpret them.
The row holds no value, no subject, and no address. The adapter does not
write it: an adapter that reaches into the database is a domain, not an
adapter. It is not a `core.event`. An event's kind is a domain's, and its
payload is the place 0049 leaves personal data that erasure does not
reach.

**That record sees what was sent and not looked at. It does not see what
was not sent.** A key the payload does not have is not an unnamed key.
An absence of that kind is measured beside the record. That is what 0078
did from a mailbox.

**A key a decision has put on the type leaves the journal.** The
comparison is against the type, so once the type names the key the next
payload does not return it, and nothing is written. The journal goes out
on its own as decisions close the gap. That is the sign it measures the
payload. A key named in a decision and not yet on the type is still
unnamed, and the journal still records it.

**The values are not this decision.** Keeping them would be another one,
and it would need the erasure rule 0049 withholds from a payload.

## Rules out

- Failing the call because a payload carried a key its type does not name.
- Recording a value, an address, a name, or a subject identifier on that row.
- Putting the names in `core.event`, or only in the output of the command.
- Reading the record of unnamed keys as evidence of a key the payload did not have.

## Would reverse it

A contract that names every key a payload may carry, so that an unnamed
key is a refusal rather than a record.

## Not built yet

The parse still returns the payload as the type. Nothing compares the
keys. `core.untyped` does not exist, and nothing writes a row when a set
of names changes.
