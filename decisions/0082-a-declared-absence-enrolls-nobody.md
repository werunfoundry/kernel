# 0082 — A declared absence enrolls nobody

Completes [0065](0065-the-kernel-writes-what-is-delivered-and-every-message-says-how-to-stop.md) and [0079](0079-the-way-out-exists-twice-and-the-kernel-knows-one.md).
0065 is titled so that every message says how to stop, and its section 2
sets neither a guard nor a refusal. 0079 left the header in the response
already held, and left reading it open.

rests on [0051](0051-a-sequencer-says-what-it-cannot-do-and-proves-what-it-did.md).
A declared incapacity is a fact of the system. The kernel refuses from the
declaration, before any call.

## What was found

Three paths record `absent` and enroll. The plan is chosen in `enrol.ts`
before anyone is reached:

- the sequencer binding sets no way out;
- the adapter offers none in a body, or does not say that it offers one;
- the adapter knows its way out before the call, which the kernel does not write yet.

On each, the provider's steps are compared with the line not required, so
a step that renders nothing after its body agrees. The way-out variable
is not uploaded. The body carries no line. The slot after the body is
empty. The enrolment settles `enrolled`, and records `absent`.

These three paths are the declaration 0051 describes. The adapter has said
what it does not do. 0065, section 2, then states: "There is no guard and
no refusal."

The header is the field 0079 found. The campaign read already made for the
steps, and the one a dry enrolment makes for the status, carries
`insert_unsubscribe_header`. On the campaign that was read, its value was
`true`. The steps type names `sequences` only. The status read names
`status` only. Both reads happen before the upload. The field is received
and dropped.

Whether a recipient sees that header is not one measurement. 0065 found
that the client it read showed no unsubscribe affordance. 0079 records a
one-click on the header that did arrive. The two do not agree. Neither
says the header reaches every recipient.

## Decided

**The three paths enroll nobody.** They are the declaration, and a
declaration is not revoked by a setting on the campaign. The refusal is
the command refusing to start, the same one a malformed line already
gets: thrown before a run is opened, so nobody is enrolled and no row is
written.

**The field is read, and the reading is a record, not a permission.**
`insert_unsubscribe_header` is taken from the campaign response the steps
read and the dry status already request. No further call. The enrolment
records whether it was set, beside the line's state. A value of true does
not enroll a path the declaration refused, and it does not count as the
way out.

**A line the kernel writes remains the way out it names.** The same read
records whether the header was set beside that line. The record is the
field. It is not a second permission.

**0065's title does not become true, and it has to be said otherwise.**
Refusing the three paths does not make every message say how to stop. A
cut still omits the line. A rewrite that fails after the upload still
leaves the person enrolled, which 0067, section 3, keeps. And the header,
even when the field is set, is a display on the receiving client. The
measurements of that display contradict each other, and this decision
does not treat either as settled. Citing 0065's title as the rule would
say the body speaks.

**Cut is the instance's choice, and it still enrolls.** The binding sets
`wayOut` to `cut`. The plan records `cut`, the enrolment is made, and the
row says the instance cut the line (0065, section 2). It does not cover an
adapter that declared no line, and it does not cover a rewrite that failed.
Those are `absent`. This decision refuses the first and leaves the second.
A declared absence enrolls nobody, and a chosen cut lets a message leave
whose body does not carry the way out: the cut is a person's choice and
the enrolment records it, whereas an order does not enroll a protected
account (0004), because that order would undo a protection the kernel
holds rather than record a choice it was given.

**The template's sandbox is not one of the three paths.** It declares its
way out `known_after`, and its binding sets a line. `try-instance` expects
that enrolment `written`, the line read back. Both stand. Its other oracle
expects the sequence the sandbox is told to refuse: enrolled, `absent`,
because the rewrite failed after the upload. That is 0067, section 3, and
it stands too. What this decision does refuse is the template's other
sentence, that leaving `wayOut` out enrolls people with no line. That is
the undeclared path. When this is built, that sentence is wrong.

**This title is not a rewrite that fails after the upload.** That person
is already enrolled. This decision does not withdraw them. Do not cite
this title for that enrolment.

## Rules out

- Enrolling on one of the three paths.
- Treating `insert_unsubscribe_header` as a permission to enroll, or as a
  way out that reaches every recipient.
- Citing 0065's title as the rule this decision leaves standing.
- A further call to learn the field.

## Would reverse it

The three paths ceasing to be a declaration of what the adapter cannot do,
because the kernel writes the line before anyone is reached. A setting on
the campaign does not reverse it.

## What this does not reach

A line whose write fails after the upload. 0067, section 3, leaves that
enrolment standing and does not suspend it. Nothing here withdraws it.

## Not built yet

The three paths still enroll and record `absent`. Leaving `wayOut` out of
the template's binding still enrolls, and the comment still says so.
`try-instance` still expects the refused rewrite to enroll and record
`absent`. The campaign read still drops the field. The enrolment still
has no place for it.
