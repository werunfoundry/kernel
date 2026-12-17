# 0094 — An approval names the text it covers

> Built by #196: `approve` refuses an omitted subject or body; a null
> subject is said on purpose. The named text is compared to the locked
> row. `approveAsPerson` and `kernel-approve` pass the text just shown.

Completes [0027](0027-a-draft-waits-on-its-lane.md) and
[0093](0093-a-network-surface-is-attested-by-an-issuer-the-host-named.md).

0027 could stay silent because the terminal made the question moot. The
showing and the approval are one gesture there, so the text on the row at
the approval is the text just shown, for as long as nothing else writes
between them. 0027 was not wrong about what it decided. It decided that
what goes out is what was approved, and it froze that text. It did not
decide that the approval is of the row.

0093 is the form of the gap. What the terminal made obvious, the call has
to say. 0093 said it of the address: the statement carries the key, or it
does not write. This says it of the text.

## What was found

On `main` at `4f9448a`.

In `approve` (`domains/acquisition/runtime/draft.ts`), the body is
`review.renderedBody ?? current.renderedBody`, and the subject likewise,
and the edit is that pair against `current`. `current` is the row at the
lock. A call that names only the draft approves the row as it then stands.
0027, *Decided*, gives an undecided draft the new text when the same
person, step and experiment are proposed again. Between a showing and a
later call, the text approved need not be the text that was shown, and
`edited_before_approval` records false against a text nobody read.

At the terminal the gap has no occasion to be named. `kernel-approve`
shows the draft and approves it in the same process. On a surface they
are two calls, and something can write between them.

No decision says the approval is of the row rather than of the text. 0027,
*Decided*, freezes the rendered text once decided, so what goes out is
what was approved. The trigger allows the text to change until then.
0093, *Decided*, "The kernel does not watch the person look." The key the
statement must carry again is the address.

## Decided

**The call carries the text, not a digest of it.** The subject and the
body. The body is a string. The subject is a string, or null said on
purpose: the step is sent without one. Omitting either is not that null.
An approval that omits either does not write.

The refusal is: an approval names the text it covers.

A digest would refuse a row that moved without carrying the body again.
It cannot name the text the approval covers when the person amends, so
the amendment would leave this call. 0072 put the amendment in the
approval. What the digest saves is given up: a second sending of the body,
and a refusal that would leave the row as it stands. The body is the text
0027 freezes. It belongs in the statement, as the address does. A digest
standing in for the text is the signature 0093 refuses, standing in for a
key the statement does not contain.

**`edited_before_approval` compares the named text to the row at the lock.**
That row is the proposal. The streak measures a correction of it. 0027,
*Decided*: "A clean human approval adds one; an edit, or a human's drop,
sets it to zero." False means the named text is that proposal. True means
it is not. The comparison is no longer the row against a default of
itself. The kernel has no other text. It does not watch the look.

**A rewrite under the approval is recorded as an edit.** If `propose`
rewrites the draft between the showing and the call, and the call names
the text that was shown, that text is written, the draft is marked edited,
and the autonomy streak goes back to zero. The person corrected nothing.
`edited_before_approval` and the streak no longer tell a human's correction
from a machine's rewrite that landed under them. That is the price of
carrying the text and not a digest of what was shown. A digest would have
refused and left the row, and the streak would not have moved. A later
reading of the mark, or of the streak, is a reading of both.

The lane's own approval does not pass through this call. It happens in
`propose`, in the same transaction as the text it writes, as 0027 decided.

**The terminal supplies the text it just showed.** 0047 and 0072 do not
change. The address is typed again. A correction is still the editor, the
corrected text shown whole, then the address. The command passes the text
it showed, the draft's or the corrected one. The person does not type the
body.

## Not decided here

Where the subject's key sits relative to the attestation. The statement
carries the address. Whether that key is inside the attestation is
[0095](0095-an-attestation-does-not-carry-the-subjects-key.md). This
decision decides the text.

## Not built yet

On `main` at `4f9448a`, `approve` in
`domains/acquisition/runtime/draft.ts` takes an omitted subject as the
row's subject and an omitted body as the row's body, and writes. A call
that names only the draft approves the row as it stands.
`editedBeforeApproval` compares that defaulted pair to the row, so an
omission records false. `approveAsPerson` passes the text only when the
person corrects; otherwise it passes who, and the row supplies the text.
The refusal of an omission, the comparison of the named text to the row
at the lock, and the command passing the text it showed are not built.

## Rules out

- An approval that names the draft and not the text.
- A digest standing in for the text.
- Reading `edited_before_approval` as false, or the streak as raised,
  because the call named nothing.
- Reading the mark, or the streak, as a human's correction alone. A
  rewrite between the showing and the call is in them too.
- A retype of the body at the terminal.

## Would reverse it

A showing the kernel observes, so the text on the row at the lock is the
text just shown, as it is at the terminal. The call would then not carry
the text.

Or the amendment leaving the approval. A digest of the text shown could
then refuse a moved row, and a rewrite under the approval would not be
recorded as an edit.
