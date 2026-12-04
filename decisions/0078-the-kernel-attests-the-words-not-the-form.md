# 0078 — The kernel attests the words, not the form

Completes [0067](0067-the-way-out-is-recorded-on-the-enrolment-after-the-body.md),
section 1 and section 3. The two records stay what the kernel hands over,
and their concatenation stays the words. What `written` attests is the
line in the provider's record.

Rests on [0065](0065-the-kernel-writes-what-is-delivered-and-every-message-says-how-to-stop.md),
whose finding was that the provider's record is not what was delivered,
and on [0051](0051-a-sequencer-says-what-it-cannot-do-and-proves-what-it-did.md),
whose answer is not the effect.

## What was found

One delivery, read in the mailbox as its raw message, quoted-printable
decoded. One part, `text/plain`. It is the message
`01a24148-0769-7b0e-ba4b-b54b7a9f593c`, dated 2026-12-04T13:39:29Z, for
the lead `01a2412c-ddd6-740c-a054-59aeb6883936`. The body's 96 bytes are
the message the kernel recorded:

`5072656d696572206d657373616765206465206c2765737361692072756e20312e20496c20706172742076657273206c27616c69617320717569206c65207265c3a76f69742c206574207665727320706572736f6e6e6520642761757472652e`

Then 4 bytes, `0d0a0d0a`. Then the way-out line, 137 bytes, the same bytes
the enrolment recorded. The first 67 are the line's words:

`506f7572206e6520706c75732072656365766f697220636573206d657373616765732c206365206c69656e20617272c3aa7465206c612073c3a97175656e6365203a20`

The other 70 are the link of lead `01a2412c-ddd6-740c-a054-59aeb6883936`.
They are the same bytes the enrolment recorded. They name a host, so they
are not copied here. Then 2 bytes, `0d0a`. Nothing after.

The provider's record of that send, and of the earlier send
`01a2412f-3645-78ca-bc60-30509b68af53` of the same body, has no text part. Each html part is 241 bytes: the 96, then 8 bytes
`3c62723e3c62723e`, then the 137, and no terminator after them.

The record keeps the words and describes the form badly. Nothing the
provider exposes proves the form. What proved it is the mailbox, which
the kernel does not read.

The 96 bytes are one line. The measurement is the join between the body
and the way-out line. It says nothing about a break inside a body.

## Decided

**The kernel attests the words, not the form.** Two records, neither
rewritten, and their concatenation is what it hands over: the body's
bytes, then the line's bytes (0067, section 1).

**`written` attests that the line was written and read back in the
provider's record.** It does not attest the form of the message received.
The record of this send joined the two with `<br><br>` and carried no
text part. The delivery was one plain-text part, joined by `0d0a0d0a`.

**The closing rule holds on the delivery.** What follows the body is the
way-out line, and after it a line terminator, and nothing else.

## Rules out

- Reading `written` as the form the person received.
- Taking the provider's record of the send as proof of that form.
- Anything after the line but its terminator.

## Would reverse it

A read the kernel itself makes, of the message received, that shows the
form. Until that read exists, the form stays outside what `written`
attests.

## Not decided here

The header a campaign may set beside the line. What a later reading of
that path shows is open.

## Not built yet

Nothing. The columns stay as 0067 built them. This decision changes what
`written` is taken to mean.
