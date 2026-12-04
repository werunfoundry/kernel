# 0075 — A company with no key is not clear

Completes [0068](0068-an-account-no-company-on-record-can-match-stops-the-enrolment-until-named.md),
which stops an enrolment when a protected account cannot be matched.

Rests on [0044](0044-protection-matches-a-domains-ancestors-and-fails-closed.md),
which excludes a domain that is present and not a host, and says a blank
domain on a protected row is still no domain.

## What was found

On `main` at `cd7ba83`. `judge` in `readProtection`
(`domains/acquisition/runtime/protection.ts`) sets
`readable = !raw || isHost(host)` and, when nothing matched, returns
`readable ? "clear" : "unreadable_key"`. A domain that is absent is
readable. A domain that is present and not a host is not. `company` keeps
every verdict other than `"clear"`.

So a key that cannot be read excludes the company, and a company with no
domain and no other key does not. An external id, or an identity key, that
is present and does not match the protected set is a comparison that came
out negative: that company is clear, and stays clear. The hole is the
company that offered nothing to compare.

[0068](0068-an-account-no-company-on-record-can-match-stops-the-enrolment-until-named.md)
already stops the enrolment when a protected account is known by the
source's own identifier alone and no company on record carries it. The
ignorance is the same one: something cannot be matched. On that side it
stops the run. On this side it is `"clear"`. That side has an act that
names the account and lets the run go on. This side has none.

No frequency is claimed. A count from one instance is not one.

## Decided

**A candidate with no domain and no other key is `unreadable_key`.** No
other key means no external id and no identity key. `company` already
excludes every verdict but `"clear"`, so the exclusion follows from the
verdict and from nowhere else.

**It is released by a key on its own record, and by nothing else.** There
is no acknowledgement, and no other act, that names such a candidate
clear. [0068](0068-an-account-no-company-on-record-can-match-stops-the-enrolment-until-named.md)
names an account of the protected set that nothing on record can match.
This candidate is the other ignorance: the company being judged offered
nothing. The way out is a correction of that record — a domain that is a
host, or an external id, or an identity key — after which `judge` runs as
it does for anyone. A key that then matches is `"protected"`. A key that
was compared and did not match is `"clear"`. A domain that is present and
not a host stays `unreadable_key` when nothing else protects the company,
as 0044 decided. A blank domain on a row of the protected set is still no
domain, as 0044 decided: this decision is about the candidate, not about
that row.

**In the only instance, no company on record is in this case, so the
decision changes no verdict there today.** That is the scope of what the
change would break, not a frequency, and it is why the verdict is built
now: a later candidate with nothing to compare meets a rule that is
already the code, not a hole discovered against a live list.

## Not built yet

On `main` at `cd7ba83`, `judge` still returns `"clear"` when the domain is
absent and nothing matched.

## Rules out

- Treating the absence of a key as `"clear"`.
- A second condition beside `company`, which already means "not clear".
- Excluding a company whose key was read and did not match.
- An act that names the candidate clear while its record still has nothing
  to compare. The release is the key.
- A frequency read off one registry, including the count above.

## Would reverse it

A decision that an unmatched company with nothing to compare may be treated
as unprotected. A target list whose every candidate carries a key only
means the verdict is not reached. It does not remove it.
