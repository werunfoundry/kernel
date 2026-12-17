# 0089 — A command without a hand is the instance running it

> Completed by [0098](0098-a-surface-may-start-what-stays-inside-and-names-what-leaves.md):
> a person on a network surface may start an act the route reaches in
> runtime; that is not the instance running a command, and no route
> launches one.

Completes [0057](0057-a-newly-protected-account-is-stopped-when-a-run-looks.md)
and [0039](0039-events-are-pulled-and-kept-decisions-are-a-persons.md).
What calls a command that is not a person's is the instance, running the
published command, and the calendar stays outside this repository.

rests on [0084](0084-a-hosted-entrys-file-is-at-the-instance-root.md),
[0048](0048-a-runs-trigger-is-the-channel-its-command-says.md),
[0040](0040-an-http-api-and-erasure-declared-per-domain.md) and
[0072](0072-a-template-is-never-rewritten-and-a-person-starts-an-experiment.md).
The entry stays on `createApi`, the channel is the one 0048 already names,
an agent's draft is not this class, and an enrolment still does not run on
its own before the act that stops an experiment.

## What was found

On `main` at `bf91b39`.

0057 leaves the occasion to the instance and, *Not decided here*, "how an
instance schedules it". 0039 does the same for the pull, *Not done here*:
"No schedule. `kernel-inbound` is a command; when it runs is the instance's
business."

Around that opening, already decided:

- 0040, *What the API assumes of an actor*: "An agent behind the token can
  do over HTTP what an agent may do, and nothing a person must."
- 0048, *Decided*: "`run.trigger` says the channel, `actorType` says who."
  `kernel-stop-protected --scheduled` already passes `cron` and `system`.
- 0084, *What it calls is `@werunfoundry/api`*: "The package is what reaches
  a domain's `runtime/`. The entry does not, and it does not invent a second
  way to."
- `createApi` serves five routes. None launches a command. `POST /v1/drafts`
  calls `propose`.

`kernel-inbound` and `kernel-enrol` pass `human` and `cli`. A run of either
started by anything but a person is recorded as that person's.

## Decided

**The instance runs the command.** A command that is not launched by a hand
is run by the instance, as the published command. The command passes
`trigger: cron` and `actorType: system`. That is the channel 0048 already
gives a run reached on a schedule. The command says it. The caller does not
invent another.

**The class is every machine act.** `kernel-stop-protected` is the command
that already records the pair, with `--scheduled`. `kernel-inbound` and
`kernel-enrol` are the same class on the day the run is not a person's: the
same caller, the same channel. A person's run of them stays `cli` and
`human`.

**The calendar stays outside this repository.** The instance provides when
the command runs. The kernel provides the command, and the channel the
command passes. Nothing here declares a schedule, neither the manifest nor
a file. 0057 leaves the rate with the instance. 0039 leaves the pull's
occasion there. The how closes. Both stay where those two left them.

**`POST /v1/drafts` is the other thing.** It reaches `propose` in
`acquisition/runtime/draft` through `createApi`. That is the package
reaching a domain's `runtime/`, which 0084 assigns to the package, and an
agent doing over HTTP what an agent may do, which 0040 allows. `propose`
writes a draft. It opens no run and passes no trigger. A lane may approve
the draft. A person's approval is `approve`, which refuses every actor but
`human`, and that act is not on the API. A machine act is a command. The
draft route is not the precedent for launching one.

## Not decided here

**No route.** This opens none. It does not open a route that launches a
command, a route for an act the schema reserves for a person, or a webhook.
0084's sentence that the entry calls `createApi` is the surface the entry
mounts. It is not a route left out of this decision.

**The rate, and the means.** How often the command runs, and by which
mechanism of its own the instance runs it, stay the instance's. The kernel
does not choose the rate (0057).

**Enrolments, or drafts, running on their own.** Enrolment is in the class,
so the caller on that day is the one above. 0072, *Not decided here*, still
holds: "the scheduler must not be built before the act that stops it is
decided." This decision does not decide that act, and it does not build a
run of enrolments or of drafts on their own.

**A process.** Nothing declares one. Nothing here starts to.

## Rules out

- The file the host loads launching the command, as a child process or by
  importing a domain's `runtime/`. That is the second way 0084 refuses.
- A schedule declared in this repository.
- A machine run recorded as `cli` and `human`.
- `POST /v1/drafts` taken as the way a command is launched.

## Would reverse it

A host that can run a command only by loading the instance's entry, while
0084 still confines that file to `createApi`. The command would then need a
route, and this is the decision that route reverses.

Or the calendar moving into the repository, as a declaration the kernel
reads. The rate would then be the kernel's, which 0057 and 0039 left with
the instance.

## Not built yet

On `main` at `bf91b39`. `kernel-stop-protected --scheduled` already passes
`cron` and `system`. `kernel-inbound` and `kernel-enrol` still pass `human`
and `cli`, and neither has a machine invocation. No route is added. No
schedule is declared.

> Built by #179, in part: `kernel-source --scheduled` and
> `kernel-enrol --scheduled` pass `cron` and `system`. `kernel-inbound` still
> passes `human` and `cli`. No route is added. No schedule is declared.
