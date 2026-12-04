# 0081 — A suspension that can still send is not a proof

Completes [0080](0080-a-suspension-proves-where-the-lead-sits.md).
What 0080 proved is the place. What was promised is the silence. The
status and the steps that tell them apart are already in the response.

## What was found

0080, *What was found*. The withdrawal reads the subsequence and types
the response as its id and its parent campaign, then compares the
parent. That response carries `status` and the steps. On the measured
subsequence the status was 0, and the one message step had `delay` 0
and `delay_unit` `days`. Neither is read.

The lead's read-back, which 0080 keeps as the proof, names the
subsequence and the campaign. It does not carry that status or those
steps.

## Decided

**The proof is refused when the destination can send.** From the
subsequence response it already holds, the withdrawal reads the status
and the steps. A status that sends refuses the proof. So does a message
step whose delay is zero. 0080's status 0 sat on such a step: activating
that subsequence would send, to someone who objected. The place is not
the silence.

No further call. The payload is the one 0080 already called free.

## Rules out

- Accepting the proof because the parent campaign matches.
- Reading an inactive status as silence while a step would send the
  moment the subsequence is activated.

## Would reverse it

A parking subsequence whose status cannot become one that sends, and
whose steps cannot be given a zero delay, so that the place is the
silence.

## Not built yet

The withdrawal still types the subsequence as its id and its parent
campaign, and still compares the parent alone.
