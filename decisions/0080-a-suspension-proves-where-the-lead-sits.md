# 0080 — A suspension proves where the lead sits

> Completed by [0081](0081-a-suspension-that-can-still-send-is-not-a-proof.md):
> the withdrawal reads the subsequence's status and its steps, and refuses
> the proof when that destination can send.

Completes [0051](0051-a-sequencer-says-what-it-cannot-do-and-proves-what-it-did.md).
The read-back is what a suspension records. What this read-back shows is
the lead's place.

## What was found

The shipped sequencer adapter's withdrawal moves the lead into subsequence
`26572892-89ac-42ff-801d-0df9d20b3fa6` and reads the lead again. A return
from the move is not the proof. The lead is.

For lead `01a2412c-ddd6-740c-a054-59aeb6883936` the read-back kept status
-2, that subsequence, and campaign
`84792dbb-db56-45e4-bfa9-5b8f7c98c085`. The same place was read back for
lead `01a2412c-d21c-7e51-aae8-5cdbe3e94ddd`. The check that accepts the
read-back compares the subsequence and the campaign. The lead's type
names `status`. The check does not use it.

The same withdrawal already calls `GET /api/v2/subsequences/{id}`, typed
as the id and the parent campaign, and compares the parent. That payload
carries `status` 0 and one email step whose `delay` is 0 and whose
`delay_unit` is `days`. The code reads neither.

The two steps left on each enrolment's plan are that enrolment's own
rows. Neither payload carries them. After the move they had no touch.

## Decided

**A suspension proves that the lead reads back in the parking subsequence
of its campaign.** It does not prove that no further message reaches the
person. What is promised is the silence. What is proved is the place. If
that subsequence is active, the parking is a send, to someone who
objected.

**The subsequence's status and its steps are already in the response the
withdrawal receives.** Requiring them to be read is a choice. It is not a
further call.

## Rules out

- Reading `suspended` as "nothing more can be sent".
- Taking the move's answer as the proof. The lead is read back, and the
  read-back is the place.

## Would reverse it

A read-back that includes the subsequence's status and that its steps
cannot send, measured rather than declared. Or a touch after the
suspension that shows one left.

## Not built yet

The withdrawal still accepts the lead on subsequence and campaign alone.
