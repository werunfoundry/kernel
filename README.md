# kernel

A small engine for running a company's operating work: a core that records the
work — who acted, what is being tried, what ran, what was observed, what was
concluded — and domains, each a set of verbs on that record with the objects
only those verbs touch. Never a team (0035).

**This is not ready.** Nothing here is stable, nothing is versioned, nothing is
supported. It is public from the first commit so that it stays generic by
construction — a public repository cannot quietly accumulate one company's
assumptions. That is the only reason it is public today.

Read `DOCTRINE.md` first. It is short, and it is the whole design.

## Layout

```
core/
  db/                 governance tables. Contains no business word.
  manifest/           what a domain declares and an instance fills in
  contracts/          what every contract is made of: context, result, error
domains/
  relations/          people, companies, lists, interactions, messages, relationships
    db/ contracts/    its tables; the CRM, the people source and enrichment
  acquisition/        sourcing, drafts, enrolment, sending
    db/ contracts/    its tables; the sequencer, the target list and inbound
    manifest/         the shapes of its own truths
api/                  the HTTP API and its OpenAPI document (0040)
adapters/             one folder per provider, satisfying the domains' contracts
decisions/            boundary decisions, numbered
template/             what an instance is generated from
scripts/              checks that make the doctrine enforceable
```

## Status

| Piece | State |
| --- | --- |
| Doctrine | written, and checked by `scripts/check.mjs` |
| Schema | written; migrations generated, and applied by `kernel-migrate` in a generated instance in CI |
| Contracts | written, every capability: target list, people source, enrichment, sequencer (every channel), inbound, metrics, CRM (0013–0018, 0030) |
| Manifest | written, validated |
| Binding resolver | written; a contract bound once, per channel (0015), or in sequence by the keys each source finds (0030) |
| Run recorder | written |
| Boot | written; resolves every name from the instance (0007) |
| End to end | in CI, a generated instance migrates, verifies, and from the packs on plain Node runs the inbound pull, the API, the sourcing path dry and live, a person's acts (0047), the enrolment from the list they constitute, carrying its approved messages — dry, live and replayed (0019, 0064) — and an erasure (0049) |
| Sourcing path | written (0031): company pass by protection and the CRM before any spend — lazy, only as far as the run needs, resuming after what earlier live runs examined (0043) — people, completion in sequence, person pass on the completed identity, every address at the targeted company (0045); run in CI on a generated instance, and on a real instance (0043–0045); what a run kept reaches a person through a list, drafts and their approval (0064) |
| A person's acts | commands at a terminal, refused without one (0047): `kernel-stage`, `kernel-relationship`, `kernel-list`, `kernel-decide`, `kernel-approve` — a draft approved one at a time, its address typed again (0027), or corrected first in the person's editor, the correction marked and the streak reset (0072) — `kernel-opt-out` — an objection read in a reply, recorded and its sequences stopped (0065 §3) — `kernel-experiment` — an experiment recorded in draft, then started, refused with no template (0072) — `kernel-template` — a template recorded, its whole text shown, never rewritten: replaced while no draft cites it, corrected after by a variant marked as a correction (0072) — beside `kernel-acknowledge`, `kernel-erase` and `kernel-attest-stop` |
| HTTP API | written (0040): `kernel-api`, one token per instance; health, a run, listing and proposing drafts, an erasure's plan. It refuses `actorType: human`, so no act reserved to a person is on it |
| Erasure | written (0040, 0049): declared per domain, reaching a person by id and by keys, anonymising a run's history rather than deleting it; `kernel-erase` at a terminal, `--plan` and the API show what it reaches and what it does not. Before any of it, each enrolment a provider may hold is suspended there, or the erasure is refused (0056); where retrying cannot help, a person attests the stop with `kernel-attest-stop`. An objector's keys survive as fingerprints in `relations.suppression`, written by the erasure alone (0052, 0062) under versions `kernel-fingerprint` generates (0058); the one reader (0055) reads them wherever the objection is read: sourcing, enrolment, drafting, queueing and the message gate. The API's plan shows the rules only |
| Sending path | the enrolment carries the kernel's messages (0064): from a frozen list to drafts and a person's approval, then `kernel-enrol --list` reads the provider's steps against the templates, writes each step's message through the gate, and enrols with the messages as the variables the steps render. Unsolicited, a cap is required and judged ahead over each person's whole plan, through a sequencer that pulls what it sent. After the body, the way-out line the instance sets on the sequencer's binding is written and read back at the provider, or the enrolment records that it went without one and why; the run says so aloud (0067, 0069). Written means read back there, not received: the closing rule was measured once in a message received, in the email adapter's README. The hand-over is withdrawn, and so is the enrolment without messages: `--list` is the only form |
| Instance template | runs as generated: every contract bound to a sandbox adapter on invented data |
| Adapters | one live sequencer, verified read-only against a real provider (0011), and its mailbox as an inbound source of replies, against a fake of its API only (0071); a warehouse target list, run against a fake of its API only; a people source and enrichment on a social network, and an asynchronous paid enrichment, both against fakes of their APIs only; a CRM, and an inbound source on the same CRM that reads booked meetings only, both against a fake of its API only; a sandbox for every contract; an API example to copy |
| Published build | wired (0008); every merge to main publishes the five as `0.1.0-main.g` and the commit (0073); packs still installed and run as an instance in CI |

## Where the work is

**The rule for now: no engine capacity is added until a real instance has run
and said what it lacks.** The contract surface is closed (0013–0022). What is
left is adapters, the defects below, and the first instance. A feature built
before that instance runs is built against a guess.

In this order, because each one is what the next needs.

**Adapters.** Bound today:
- one live sequencer, the email adapter, verified read-only against a real
  workspace (0011, 0014, 0020);
- a sandbox for every contract, so a generated instance runs as is.

Next:
- **inbound on that same email provider: built, never read live.** It reads
  the replies to the bound campaigns, and says a reply is the person's only
  when the provider marks it not automatic and it came from the lead's own
  address (0071). Those two fields are read from the provider's published
  document. Its first live read reads real people's replies, so it waits
  for the owner's explicit agreement.
- **metrics on that same email provider.** Read-only, and waiting on the
  same agreement.
- **the target list, against a real warehouse.** The adapter reads candidates
  and protected accounts from two tables and its age from an extraction
  column; it has run against a fake of the warehouse's API, not a real one.
- **enrichment and a social sequencer**, which wait for the choice of tools.

**Sending for real.** An enrolment from a list carries the kernel's
messages, each written through the gate first (0064). Unsolicited, it needs
a cap, judged ahead over each person's whole plan against what already
reaches them, and a sequencer that pulls what it sent; the touches pull
records each step as a touch. The enrolment without messages is removed:
nothing reaches a person past the message gate (0050, defects 1 and 2).

**Withdrawing someone whose account becomes protected later.** Every
enrolment run, and `kernel-stop-protected` on the instance's schedule,
suspends the enrolments running at an account protection now excludes
(0057), found by the company the registry recorded (0026). It cannot find
one at an account the protected set knows by the target list's own
identifier alone: the registry records no such identifier. It names those
accounts each time, and an enrolment there keeps running until a person
stops it at the provider (0068).

**Never exercised on a real enrolment.** The first real run stops one of its
people by erasure instead (0056), because exercising this needs a company
that becomes protected while someone there is in a sequence, and a protected
row written by hand to stage it lies about the protected set (the warehouse
adapter's README, *One row written by hand*). It is the central mechanism of
protection's half that acts after enrolment, and it is the second run's to
exercise, on a company the protected set comes to hold for real.

**Sourcing pays before it reads the opt-out.** A known defect, next in
line. The person pass reads the objection (0055) on the completed identity,
after the enrichment sources were asked (`source.ts`): a person who objected
under a key the people source already gave is paid for, then excluded.
Protection by address is asked before paying; the objection is not.

**The enrolment's dry run does not ask the message gate.** A known
defect. A dry run is what a person reads before committing, and it reports
enrolled someone the live run refuses at the gate: measured with drafts a
lane approved for an experiment no longer running. Drafts a person approved
are not concerned. The rule, and the other check met only live, are written
at the top of `enrol.ts`.

**No command records a person the instance already knows.** A product
limit, not a detail of one run. A person is written only by the sourcing
path, and again by the enrolment of someone already on record
(`recordPerson`); the inbound pulls create nobody from an event, and a
person's commands refuse a key that names nothing (0047). So a contact met
outside sourcing — a referral, a conversation, an address of one's own to
test with — cannot be put on a list (`kernel-list`) except by writing the
row directly, outside any command and any run.

**Lifecycle stages are a closed enum, and must not be.** A known defect, not
an open question: what to do is settled, and it gets expensive on a date.

`acquisition.lifecycle_stage` is a Postgres enum — `targeted`, `engaged`,
`opportunity` — carried by `acquisition.person_state` and
`acquisition.company_state`, one row per declaration (0036). `customer` and
`lost` left it for `relations.relationship`, where `lost` is written
`former_customer`, and `unknown` left it too (0036). Two neighbouring fields
were given the opposite treatment, and the reasoning is written beside them.
`core.experiment.type` is text because "a Postgres enum cannot be extended by
a domain without that domain migrating a type it does not own".
`relations.touch.channel` is text because an acquisition domain and a
marketing domain "do not share a closed channel list". The vocabulary a domain
declares in its `domain.yaml` — `channels`, `experimentTypes`, `eventTypes` —
exists for exactly this. `lifecycle_stage` does not use it.

It is the same case. A lifecycle stage is not a structural fact of the engine;
it is a company's vocabulary for its own funnel. A product-led motion has
"signed up", "activated", "expanded"; a sales-led one has "SQL", "SAL". The
values in the enum are one company's funnel, cut into a Postgres type no other
domain owns. Compare `acquisition.draft_state`, which is an enum and should stay one:
it is the engine's own state machine, and the engine owns it.

The fix proposed is text, a vocabulary declared in `domain.yaml` beside
`channels`, checked against the union of the enabled domains. It was put at
about ten lines while nothing wrote these tables. `kernel-stage` writes them
now (0036, 0047), so on an instance that has declared a stage the same change
is a data migration on a Postgres type, and a value cannot be dropped from a
Postgres enum (0044). Note what "like `channels`" means today: the manifest
validator reads the declaration; the enrolment path only routes to declared
channels (0015); `kernel-inbound` writes a touch only on a declared channel
(0039); the enrolment from a list holds its templates' channels against the
provider's steps, not against the declared ones (0064). Adding a vocabulary key to `domain.yaml`
changes how a domain contributes its vocabulary, which is a decision record
when the change is made.

**Publication.** Every merge to main publishes the five packages to the
public registry as `0.1.0-main.g` and the commit (0073). The packs are still
built and run as an instance in CI (0008); that proves the packed bytes, not
what the registry serves.

**The first instance runs.** Generated from `template/`, in its own
repository, with real adapters, it has run against real data: 0043 to 0045
report its runs. It decides what is built next.

### Not built yet, and recorded where it was decided

- A rolling window is approximated by a closed one, and the engine plans
  against the approximation (0020).
- `assert.ok(expr)` without a message, in the rest of the test suite: under
  tsx a failure hangs instead of failing, because Node re-reads the source to
  rebuild the message. Fixed in the enrichment adapter's tests only.

**Protection reads a table built for it, and names what it cannot protect.**
The protected route's freshness reads the time the table was built (0019,
doctrine 6) — never a time computed when the query runs, which would make
every read look fresh. Accounts match on their domain or their company id,
either enough (0033), and are counted by customer. A customer with no key on
any of its rows is protected by nothing: it stops every run, naming itself,
until a person acknowledges it with `kernel-acknowledge` — and every run then
says it is uncovered (0034). Giving it a key upstream is the fix; the
acknowledgement only makes the hole visible and owned. The same holds, for
the enrolment, of an account known by the target list's own identifier
alone: no company on record carries it, so it stops every enrolment until a
person names it with `kernel-acknowledge --account`, one account at a time
(0068).

#### The objects phase 3 was going to build — what exists, and what is not wired

Most of what the core needs is already in the schema. What is missing is
whatever writes it, reads it, or connects it to the rest.

**`core.experiment`**
- *There:* a unique `slug`; `type` as text, from the domains'
  `experimentTypes`; `status` (`draft`, `running`, `measuring`, `validated`,
  `killed`); `hypothesis_ref`, the objective that lives elsewhere, as a
  reference; `lane` and `autonomy_streak`; `targets`; `metric`,
  `kill_threshold`, `minimum_sample`, `budget_eur`; the run window and the
  measurement window; `baseline_snapshot`. The domains declare `metrics` and
  `experimentMetrics`, and `kernel-verify` reports which experiment types the
  bound metric sources can judge (0018).
- *Written by:* `kernel-experiment` (0072), at a terminal: `record`, in
  `draft`, its `type` checked against the declared types; `start`, to
  `running`, refused with no template. Nothing leaves `running`: stopping
  is not decided. `core/runtime/experiment.ts` writes `autonomy_streak` on
  each human review (0027).
- *Read by:* `laneOf` (lane and streak), the draft's gate (`status` must be
  `running` to queue) and the message's: `status` must be `running` for
  every message tied to an experiment, whoever approved it (0072), and
  `lane` for a lane's approval (0038). `acquisition.template`, `acquisition.draft`, `relations.message` and
  `relations.touch` reference it.
- *Not wired:* the status transitions past `running`, and in the schema
  as the draft's are; anything that reads the threshold, the sample, the
  budget, the windows or `targets`; the link to enrolment — the enrolment path
  enrols into a `sequenceKey`, the registry (0026) has no experiment, and the
  provider's campaign is an adapter option, so "the experiment replaces the
  campaign" is that link, not a new table.

**`core.decision`**
- *There:* one line a person writes about an experiment (0039): the
  experiment, the conclusion, why, and the `readings` it rested on, frozen as
  read. Append-only and a person's, in the schema.
- *Written by:* `recordDecision` (`core/runtime/decision.ts`), each in its
  own run, which a person reaches through `kernel-decide`, at a terminal
  (0047). *Read by:* nobody yet.
- *Not wired:* reading the figures — `readMetric` in
  `core/manifest/measure.ts` reads one through a source and applies the
  not-applicable rule (0021), and nothing but its tests calls it; the only
  metric source bound anywhere is the sandbox; tying a decision to the
  experiment transition it causes (killed, validated, extended), and writing
  `baseline_snapshot` when the measurement window opens.

**`core.event`**
- *There:* appended and never updated (0039), unique on the source and its
  event id, with when it happened and the run that read it. Whether an event
  was handled is a run naming it (`run.event_id`).
- *Written by:* `recordEvent` (`core/runtime/event.ts`), which refuses an
  undeclared type, called by `kernel-inbound`: each source bound to `acquisition`'s
  `Inbound` is read after its cursor (`acquisition.inbound_cursor`, locked for the
  read: one writer per source), and each event is stored once, with an
  inbound `touch` when it names a recorded person and a declared channel,
  is a reply, a meeting booked or a signup, and its source says the person
  did it themselves (0071), and the opt-out applied for
  `acquisition.unsubscribe`.
- *Read by:* nobody directly. The inbound touch written beside it is read
  by the reactive lane, in the draft's gate and the message's: a touch from
  the person, on the channel, inside the caller's window, licenses a reply
  (0042).
- *Not wired:* a metric source over the event record; a process an event
  triggers.

**Processes**
- *There:* `run.process_key`, written as free text — `instance.verify`,
  `acquisition.enrol.<sequence>`; `run.trigger`, an enum (`webhook`, `cron`, `cli`,
  `manual`). A command passes `cli` when a person runs it (0048).
  `kernel-stop-protected --scheduled` passes `cron`, with `actorType: system`.
  `webhook` has no writer. Runs recorded before 0048 by an erasure or a person's
  declaration, list or decision read `manual`, which stays in the enum.
- *Not there at all:* a process. `core.run`'s comment says a process key
  matches "a process declared in the manifest", and the manifest has no such
  field. Nothing declares a process, nothing schedules one, and nothing routes
  an event to one. 0017 rules out a webhook endpoint in the kernel, so a
  trigger is a pull on a schedule or a command — and what a process *is* has
  to be decided before anything triggers it.

### Set aside, and why

- **Managing a pool of senders** — warm-up, rotation, health — belongs to the
  provider, not to the kernel.
- **An MCP server** waits: it comes as a thin adapter over the HTTP API, so
  that it inherits the API's access rules rather than imposing its own (0040).
- **Reading runs back** — listing, filtering, dashboards — waits until there
  are enough runs to read.
- **Retention** of what names a person outside the database — backups,
  execution logs, working copies — is the instance's: `kernel-erase` does not
  reach it, and says so (0049). Erasure itself is built (0040, 0049), and
  so are the register an objection survives in (0052, 0062) and its one
  reader (0055).
- **The experiment object**, beyond the row that exists, waits until a real
  campaign has run.

### Open questions

- Which tool sequences the social channels.
- What shape `Inbound` takes when one instance reads events from several
  sources at once — one binding per source, or one per event type.
- Where a diagnostic metric is declared. `experimentMetrics` now says only
  what judges an experiment (`channel_test` dropped `acquisition.replied` for that
  reason), and a metric worth reading beside the judgement has nowhere to be
  named.

### Known unknowns

- Whether the sources behind a target list can report their own staleness. A
  warehouse table with an extraction column can, and the adapter reads its
  oldest row by default; any other source is still an open question. One
  that cannot makes fail-closed on freshness unimplementable, and `TargetList`
  would need a different shape.
- What a contract change costs once an adapter outside this repository
  implements one. The answer is cheap today and will not stay cheap; see 0005.

## Contributing

Not open yet. See `CONTRIBUTING.md`.
