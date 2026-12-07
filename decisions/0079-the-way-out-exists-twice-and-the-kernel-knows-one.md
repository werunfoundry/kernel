# 0079 — The way out exists twice, and the kernel knows one

> Completed by [0082](0082-a-declared-absence-enrolls-nobody.md):
> the kernel reads `insert_unsubscribe_header` from the campaign response
> it already holds, and records it. The field is not a permission to enroll.

Completes [0067](0067-the-way-out-is-recorded-on-the-enrolment-after-the-body.md)
and [0064](0064-one-verb-reaches-a-person-and-carries-the-message.md).
The states of 0067 describe the line the kernel writes. 0064 left the
header open.

Rests on [0065](0065-the-kernel-writes-what-is-delivered-and-every-message-says-how-to-stop.md),
whose received message carried `List-Unsubscribe` and
`List-Unsubscribe-Post`.

## What was found

`GET /api/v2/campaigns/84792dbb-db56-45e4-bfa9-5b8f7c98c085`, the read the
shipped sequencer adapter already makes for the steps and for the status,
carries `insert_unsubscribe_header`, and its value is `true`. The steps
read names `sequences` only. The status read names `status` only. The
field is received and dropped. No further call is needed to know it.

The line is what the adapter writes onto the lead. No call sets the
headers.

Two arrivals, and the provider does not distinguish them.
`email_click_count` is 0 on both leads.

- The link. Lead `01a2412c-ddd6-740c-a054-59aeb6883936` read status -2 at
  2026-12-04T13:40:49.661Z. Event `4f26bf8f-2088-486e-a749-919c9c79411f`,
  `provider_event_id` `unsubscribed:01a2412c-ddd6-740c-a054-59aeb6883936`,
  `occurred_at` that same time.
- The header's one-click. Lead `01a2412c-d21c-7e51-aae8-5cdbe3e94ddd` read
  status -2 at 2026-12-04T14:30:16.653Z. Event
  `d210c5dd-f711-44cf-af54-3e0f44049ca6`, `provider_event_id`
  `unsubscribed:01a2412c-d21c-7e51-aae8-5cdbe3e94ddd`, `occurred_at` that
  same time.

Both payloads have the keys `attribution`, `occurredAt`,
`providerEventId`, `subject` and `type`. Both attributions are channel
`email`, sequence `run1`. Neither has a field for which control was used.
The unsubscribes pull reads a lead the provider lists as unsubscribed and
builds one `acquisition.unsubscribe` per lead.

## Decided

**The way out exists twice. The kernel knows the line.** It writes that
line, and `written`, `cut` and `absent` describe it. It does not write
the header, it does not read `insert_unsubscribe_header`, and it would
not see that field turned off.

**The second way out is not a hole in the register.** When the provider
marks the lead unsubscribed, the link and the header arrive as one event
of one shape. The kernel cannot say which control was used. The
provider's click count cannot either.

Knowing the header from the campaign response already in hand is a
choice. It is not a missing call.

## Rules out

- Reading `written`, `cut` or `absent` as a statement about the header.
- A second event for the header. The provider does not give one.
- Taking the two arrivals as evidence the kernel can tell the controls
  apart.

## Would reverse it

A field the unsubscribes pull can read that says which control was used.
`email_click_count` is not that field. It was 0 both times.

## Not decided here

Whether the kernel starts keeping `insert_unsubscribe_header` from the
response it already receives.

## Not built yet

Nothing is added. The campaign read still drops the field. The event
still names no control.
