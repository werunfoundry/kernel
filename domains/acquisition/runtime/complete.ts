/**
 * acquisition/runtime — completing a working set by submitting, then
 * collecting (decisions 0101, 0104).
 *
 * Submit posts one job per member still to ask, writes the ledger, and
 * returns. When the find wrote no handle, submit first resolves it and
 * commits that handle per member, before the POST. Collect reads each
 * recorded job and writes what came back. Neither waits on the enrichment
 * source. A second submit sees only the members with no identifier, skips
 * handles already committed, and returns how many are still left to submit
 * and how many of those still need a resolution.
 */

import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";

import { hostOf, normalizeIdentity } from "@werunfoundry/core/identity";
import type { Identity } from "@werunfoundry/core/identity";
import { abandonRun, openRun, type ActorKind, type Database, type OpenRun, type Trigger } from "@werunfoundry/core/runtime/run";
import type { Crm } from "@werunfoundry/relations/contracts/crm";
import type { Completion, Enrichment, EnrichmentSource, SequenceResult } from "@werunfoundry/relations/contracts/enrichment";
import { acceptCompletion } from "@werunfoundry/relations/contracts/enrichment";
import type { PeopleSource } from "@werunfoundry/relations/contracts/people-source";

import type { TargetCompany, TargetList } from "../contracts/target-list.js";
import { workingSetJob, workingSetMember, workingSetResolution, workingSetSpend } from "../db/schema.js";
import type { Protection } from "./protection.js";
import {
  close,
  companyIdentityOf,
  emptyReport,
  fell,
  keepFromSequence,
  membersCount,
  noter,
  protectionFor,
  SOURCING_CONTRACTS,
  Stop,
  subjectOfPerson,
  type CompleteRequest,
  type Outcome,
  type PersonPass,
  type Someone,
  type SourceDeps,
  type SourceReport,
} from "./source.js";
import { readWorkingSet, Refused, toComplete } from "./working-set.js";

export type { CompleteRequest };

const SUBMIT = "acquisition.working_set.submit";
const COLLECT = "acquisition.working_set.collect";
const ADOPT = "acquisition.working_set.adopt";

type JobRow = typeof workingSetJob.$inferSelect;
type ResolutionRow = typeof workingSetResolution.$inferSelect;

const HANDLE = "social_profile_handle";

function bound(deps: SourceDeps) {
  const targets = deps.registry.get(SOURCING_CONTRACTS.targetList) as TargetList | undefined;
  const crm = deps.registry.get(SOURCING_CONTRACTS.crm) as Crm | undefined;
  const people = deps.registry.get(SOURCING_CONTRACTS.peopleSource) as PeopleSource | undefined;
  const sources = deps.registry.sequence<Enrichment>(SOURCING_CONTRACTS.enrichment);
  if (!targets) throw new Error(`no adapter is bound to "${SOURCING_CONTRACTS.targetList}": protection is read from it`);
  if (!crm) throw new Error(`no adapter is bound to "${SOURCING_CONTRACTS.crm}": the CRM is an exclusion source, and completing without it would keep people it knows`);
  if (!people) throw new Error(`no adapter is bound to "${SOURCING_CONTRACTS.peopleSource}": submit resolves a handle the find did not write`);
  if (sources.length === 0) throw new Error(`no adapter is bound to "${SOURCING_CONTRACTS.enrichment}"`);
  if (typeof people.resolveCost?.amount !== "number" || people.resolveCost.amount < 0 || !people.resolveCost.unit) {
    throw new Error("the people source declares no resolution cost: a rehearsal of submit cannot price a resolution (0104)");
  }
  return { targets, crm, sources, people };
}

function checkRequest(request: CompleteRequest) {
  if (!Number.isInteger(request.maxPeople) || request.maxPeople < 1) throw new Error("maxPeople must be a positive whole number: there is no default number of paid lookups");
  if (request.want.length === 0) throw new Error("want must name at least one key kind a kept person must have");
  if (!(request.protectedMaxAgeMinutes > 0)) throw new Error("protectedMaxAgeMinutes must be a positive number of minutes");
}

async function jobsOf(db: Database, setId: string): Promise<JobRow[]> {
  return db.select().from(workingSetJob).where(eq(workingSetJob.workingSetId, setId));
}

async function resolutionsOf(db: Database, setId: string): Promise<ResolutionRow[]> {
  return db.select().from(workingSetResolution).where(eq(workingSetResolution.workingSetId, setId));
}

const handleOf = (identity: Identity) => identity.keys.find((k) => k.kind === HANDLE);

function withHandle(identity: Identity, handle: string): Identity {
  if (handleOf(identity)) return identity;
  const network = identity.keys.find((k) => k.network)?.network;
  return {
    ...identity,
    keys: [...identity.keys, { kind: HANDLE, value: handle, ...(network ? { network } : {}) }],
  };
}

const bySource = (a: JobRow, b: JobRow) => a.sourceIndex - b.sourceIndex;

/**
 * The identity as collected answers have left it. A later source is asked
 * of this, not of the person as found: keys an earlier job added stay.
 */
function identityAfter(found: Identity, jobs: JobRow[], vocabulary: SourceDeps["identity"]): Identity {
  let identity = normalizeIdentity(found, vocabulary);
  for (const job of [...jobs].filter((j) => j.collectedRunId && j.answer).sort(bySource)) {
    const taken = acceptCompletion(identity, job.answer as Completion, vocabulary);
    if ("accepted" in taken) identity = taken.accepted;
  }
  return identity;
}

const missingOf = (identity: Identity, want: string[]) => want.filter((kind) => !identity.keys.some((k) => k.kind === kind));

/**
 * Members submit would POST: included, not completed, no open job, and a
 * source still to ask. A row with no id — asked, or the id never came
 * back — is not submitted again (0101).
 */
async function toSubmit(db: Database, setId: string, sources: readonly EnrichmentSource[], vocabulary: SourceDeps["identity"], want: string[]) {
  const pending = await toComplete(db, setId);
  const jobs = await jobsOf(db, setId);
  return pending.filter((m) => {
    const rows = jobs.filter((j) => j.memberId === m.memberId).sort(bySource);
    if (rows.some((r) => r.jobId === null)) return false;
    if (rows.some((r) => r.jobId !== null && r.collectedRunId === null)) return false;
    if (!m.person) return true;
    const identity = identityAfter(normalizeIdentity(m.person, vocabulary), rows, vocabulary);
    const missing = missingOf(identity, want);
    if (missing.length === 0) return false;
    return sources.slice(rows.length).some((s) => missing.some((kind) => s.finds.includes(kind)));
  });
}

/**
 * How many members a later submit would still POST, and how many of those
 * still need a paid resolution. A handle already committed is not resolved
 * again (0104). A refused resolution is not submitted.
 */
async function remainingCounts(
  db: Database,
  setId: string,
  sources: readonly EnrichmentSource[],
  vocabulary: SourceDeps["identity"],
  want: string[],
): Promise<{ remainingToSubmit: number; remainingToResolve: number }> {
  const pending = await toSubmit(db, setId, sources, vocabulary, want);
  const jobs = await jobsOf(db, setId);
  const resolutions = await resolutionsOf(db, setId);
  const byMember = new Map(resolutions.map((r) => [r.memberId, r]));
  let remainingToSubmit = 0;
  let remainingToResolve = 0;
  for (const m of pending) {
    const row = byMember.get(m.memberId);
    if (row?.refused) continue;
    remainingToSubmit++;
    if (!m.person) continue;
    const prior = jobs.filter((j) => j.memberId === m.memberId);
    const identity = identityAfter(normalizeIdentity(m.person, vocabulary), prior, vocabulary);
    if (handleOf(identity) || row?.handle) continue;
    remainingToResolve++;
  }
  return { remainingToSubmit, remainingToResolve };
}

async function pendingCollect(db: Database, setId: string): Promise<number> {
  const rows = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(workingSetJob)
    .where(and(eq(workingSetJob.workingSetId, setId), isNotNull(workingSetJob.jobId), isNull(workingSetJob.collectedRunId)));
  return Number(rows[0]?.n ?? 0);
}

async function openSpend(db: Database, setId: string): Promise<{ runId: string } | undefined> {
  const rows = await db.select({ runId: workingSetSpend.runId }).from(workingSetSpend).where(eq(workingSetSpend.workingSetId, setId));
  return rows[0];
}

async function takeSpend(db: Database, setId: string, runId: string): Promise<void> {
  try {
    await db.insert(workingSetSpend).values({ workingSetId: setId, runId });
  } catch {
    const held = await openSpend(db, setId);
    throw new Refused(`a spend is already open on this working set: run ${held?.runId ?? "unknown"}`);
  }
}

async function releaseSpend(db: Database, setId: string, runId: string): Promise<void> {
  await db.delete(workingSetSpend).where(and(eq(workingSetSpend.workingSetId, setId), eq(workingSetSpend.runId, runId)));
}

/**
 * The ledger row, committed alone, before the POST (0101). Nothing else
 * shares this transaction.
 */
async function writeAsked(
  db: Database,
  row: { workingSetId: string; memberId: string; sourceIndex: number; actorType: ActorKind; actorId: string | null; runId: string },
): Promise<string> {
  const inserted = await db.transaction(async (tx) =>
    tx
      .insert(workingSetJob)
      .values({
        workingSetId: row.workingSetId,
        memberId: row.memberId,
        sourceIndex: row.sourceIndex,
        actorType: row.actorType,
        actorId: row.actorId,
        runId: row.runId,
      })
      .returning({ id: workingSetJob.id }),
  );
  const id = inserted[0]?.id;
  if (!id) throw new Error("the ledger write returned no row");
  return id;
}

/**
 * The resolved handle, committed alone, before the enrichment POST (0104).
 * Nothing else shares this transaction. A kill after this write leaves the
 * handle; a later submit does not resolve that member again.
 */
async function writeResolution(
  db: Database,
  row: {
    workingSetId: string;
    memberId: string;
    handle?: string;
    refused?: string;
    actorType: ActorKind;
    actorId: string | null;
    runId: string;
  },
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.insert(workingSetResolution).values({
      workingSetId: row.workingSetId,
      memberId: row.memberId,
      ...(row.handle ? { handle: row.handle } : {}),
      ...(row.refused ? { refused: row.refused } : {}),
      actorType: row.actorType,
      actorId: row.actorId,
      runId: row.runId,
    });
  });
}

function sequenceOf(
  provider: string,
  asked: string[],
  identity: Identity,
  completion: Completion,
  vocabulary: SourceDeps["identity"],
  want: string[],
): SequenceResult {
  const cost = completion.cost ? { cost: completion.cost } : {};
  if (!completion.found) {
    return { ok: true, identity, missing: missingOf(identity, want), steps: [{ provider, asked, outcome: "not found", ...cost }] };
  }
  const taken = acceptCompletion(identity, completion, vocabulary);
  if ("rejected" in taken) {
    return { ok: true, identity, missing: missingOf(identity, want), steps: [{ provider, asked, outcome: "rejected", rejected: taken.rejected, ...cost }] };
  }
  const missing = missingOf(taken.accepted, want);
  return {
    ok: true,
    identity: taken.accepted,
    missing,
    steps: [
      {
        provider,
        asked,
        outcome: "added",
        added: [...new Set(taken.added.map((k) => k.kind))],
        ...(completion.said ? { said: completion.said } : {}),
        ...cost,
      },
    ],
  };
}

function total(costs: { provider: string; cost: { amount: number; unit: string } }[]) {
  const sums = new Map<string, { provider: string; amount: number; unit: string }>();
  for (const { provider, cost } of costs) {
    const k = `${provider}\n${cost.unit}`;
    const s = sums.get(k) ?? { provider, amount: 0, unit: cost.unit };
    s.amount += cost.amount;
    sums.set(k, s);
  }
  return [...sums.values()];
}

/**
 * Submit: POST one job per member still to ask, and return. Idempotent: a
 * second call sees only members with no identifier. Returns how many remain.
 */
export async function submitWorkingSet(deps: SourceDeps, request: CompleteRequest): Promise<SourceReport> {
  const now = deps.now ?? (() => new Date());
  const { targets, sources, people } = bound(deps);
  checkRequest(request);
  const key = request.key.trim();
  const set = await readWorkingSet(deps.db, key);
  if (!set) throw new Refused(`no working set ${key} is on record`);
  const held = await openSpend(deps.db, set.id);
  if (held) throw new Refused(`a spend is already open on working set ${key}: run ${held.runId}`);
  const refused = new Set((await resolutionsOf(deps.db, set.id)).filter((r) => r.refused).map((r) => r.memberId));
  const pending = (await toSubmit(deps.db, set.id, sources, deps.identity, request.want)).filter((m) => !refused.has(m.memberId));
  if (pending.length === 0) throw new Refused(`no member of working set ${key} is left to submit`);
  if (pending.length > request.maxPeople) {
    throw new Refused(`${pending.length} members of working set ${key} are left to submit, more than the ${request.maxPeople} this submit may pay for; nothing was submitted`);
  }

  const open: OpenRun = await openRun(deps.db, {
    processKey: SUBMIT,
    trigger: request.trigger,
    actor: request.actor,
    ...(request.actorLabel ? { actorLabel: request.actorLabel } : {}),
    dryRun: request.dryRun,
  });
  if (!request.dryRun) {
    try {
      await takeSpend(deps.db, set.id, open.id);
    } catch (thrown) {
      await open.finish({ status: "failed", error: thrown instanceof Error ? thrown.message.slice(0, 500) : String(thrown) }).catch(() => {});
      throw thrown;
    }
  }
  const report = emptyReport(open.id, request.dryRun);
  const note = noter(deps.db, open.id, report);
  const resolutionCosts: { provider: string; cost: { amount: number; unit: string } }[] = [];
  let hitsOf: Protection["hits"] | undefined;
  let submitted = 0;
  let resolved = 0;
  let wouldResolve = 0;

  const answeredFor = async (memberId: string) => {
    if (request.dryRun) return;
    await deps.db
      .update(workingSetMember)
      .set({
        completedRunId: open.id,
        actorType: request.actor.type,
        actorId: request.actor.id ?? null,
        runId: open.id,
        updatedAt: new Date(),
      })
      .where(eq(workingSetMember.id, memberId));
  };

  try {
    const protection = await protectionFor(deps, targets, request.protectedMaxAgeMinutes, now, report, open.context);
    hitsOf = protection.hits;
    const jobs = await jobsOf(deps.db, set.id);
    const resolutions = await resolutionsOf(deps.db, set.id);
    const resolvedBy = new Map(resolutions.map((r) => [r.memberId, r]));
    for (const m of pending) {
      const company = { ...(m.company as Omit<TargetCompany, "attributes">), attributes: {} } as TargetCompany;
      const display = m.display ?? undefined;
      if (!m.person) {
        await note({ pass: "person", outcome: "unreachable", company, detail: "erased since the find (decision 0049): nobody is left to complete" }, m.subject);
        await answeredFor(m.memberId);
        continue;
      }
      const found = normalizeIdentity(m.person, deps.identity);
      const exclude = async (outcome: Outcome, detail: string) => {
        report.avoidedBeforeCompletion++;
        await note({ pass: "person", outcome, company, person: found, ...(display ? { display } : {}), detail }, m.subject);
        await answeredFor(m.memberId);
      };
      report.peopleTaken++;
      const standing = protection.standing(company);
      if (standing === "protected") {
        await exclude("protected", "its company is protected now; not completed");
        continue;
      }
      if (standing === "unreadable_key") {
        await exclude("unreadable_key", `its company's domain is not a host that can be read: "${company.domain}"; not completed`);
        continue;
      }
      if (protection.person(found)) {
        await exclude("protected", "an address it already had is on a protected domain; not completed");
        continue;
      }
      const host = hostOf(company.domain ?? "");
      const attested = companyIdentityOf(company, host, deps.identity);
      if (!host || "malformed" in attested) {
        await exclude("unreachable", `the company's keys are not valid: ${"malformed" in attested ? attested.malformed : "no domain"}; not completed`);
        continue;
      }

      const prior = jobs.filter((j) => j.memberId === m.memberId).sort(bySource);
      const identity = identityAfter(found, prior, deps.identity);
      const missing = missingOf(identity, request.want);
      let sourceIndex = prior.length;
      while (sourceIndex < sources.length && missing.filter((kind) => sources[sourceIndex]!.finds.includes(kind)).length === 0) sourceIndex++;
      const source = sources[sourceIndex];
      if (!source || missing.length === 0) {
        await answeredFor(m.memberId);
        continue;
      }
      const asked = missing.filter((kind) => source.finds.includes(kind));

      // A handle the find wrote, or one already committed, is not resolved
      // again. A dry submit resolves nothing and announces what it would.
      let asking = identity;
      const already = handleOf(asking);
      const heldHandle = resolvedBy.get(m.memberId)?.handle;
      if (!already && heldHandle) asking = withHandle(asking, heldHandle);
      if (!handleOf(asking)) {
        if (request.dryRun) {
          wouldResolve++;
        } else {
          if (!people.resolveHandle) {
            throw new Stop("the people source cannot resolve a handle the find did not write");
          }
          const got = await people.resolveHandle({ identity: asking }, open.context);
          if (!got.ok) {
            if (got.error.retryable) {
              throw new Stop(`resolution stopped at ${people.provider}: ${got.error.code}: ${got.error.message}`);
            }
            const why = `the identifier no longer resolves: ${got.error.code}: ${got.error.message}`;
            await writeResolution(deps.db, {
              workingSetId: set.id,
              memberId: m.memberId,
              refused: why,
              actorType: request.actor.type,
              actorId: request.actor.id ?? null,
              runId: open.id,
            });
            await note({ pass: "person", outcome: "unreachable", company, person: found, ...(display ? { display } : {}), detail: why }, m.subject);
            continue;
          }
          const handle = got.value.handle.trim();
          if (!handle) {
            const why = "the identifier no longer resolves: the source returned no handle";
            await writeResolution(deps.db, {
              workingSetId: set.id,
              memberId: m.memberId,
              refused: why,
              actorType: request.actor.type,
              actorId: request.actor.id ?? null,
              runId: open.id,
            });
            await note({ pass: "person", outcome: "unreachable", company, person: found, ...(display ? { display } : {}), detail: why }, m.subject);
            continue;
          }
          // Committed before the POST, in its own transaction (0104).
          await writeResolution(deps.db, {
            workingSetId: set.id,
            memberId: m.memberId,
            handle,
            actorType: request.actor.type,
            actorId: request.actor.id ?? null,
            runId: open.id,
          });
          asking = withHandle(asking, handle);
          resolved++;
          const cost = got.value.cost ?? people.resolveCost;
          if (cost.amount > 0) resolutionCosts.push({ provider: people.provider, cost });
        }
      }

      if (request.dryRun) {
        // Enrichment is asked by the handle. A dry submit that would resolve
        // does not call it: the handle is not held yet, and a rehearsal
        // resolves nothing (0104).
        if (handleOf(asking)) {
          const simulated = await source.adapter.submit({ identity: asking, want: asked }, open.context);
          if (!simulated.ok) throw new Stop(`enrichment stopped at ${source.provider}: ${simulated.error.code}: ${simulated.error.message}`);
        }
        const resolving = !already && !heldHandle ? `; would resolve the handle at ${people.resolveCost.amount} ${people.resolveCost.unit}` : "";
        await note(
          {
            pass: "person",
            outcome: "simulated",
            company,
            person: found,
            ...(display ? { display } : {}),
            detail: `a dry run: the paid submission was not made, and nothing after it was decided${resolving}`,
          },
          m.subject,
        );
        continue;
      }

      // Committed before the POST, in its own transaction (0101).
      const rowId = await writeAsked(deps.db, {
        workingSetId: set.id,
        memberId: m.memberId,
        sourceIndex,
        actorType: request.actor.type,
        actorId: request.actor.id ?? null,
        runId: open.id,
      });
      const posted = await source.adapter.submit({ identity: asking, want: asked }, open.context);
      report.completions++;
      if (!posted.ok) {
        await deps.db.update(workingSetJob).set({ idMissing: true, updatedAt: new Date() }).where(eq(workingSetJob.id, rowId));
        throw new Stop(`enrichment stopped at ${source.provider}: ${posted.error.code}: ${posted.error.message}`);
      }
      if (posted.simulated) {
        await deps.db.delete(workingSetJob).where(eq(workingSetJob.id, rowId));
        continue;
      }
      if (!posted.value.jobId.trim()) {
        await deps.db.update(workingSetJob).set({ idMissing: true, updatedAt: new Date() }).where(eq(workingSetJob.id, rowId));
        throw new Stop(`the submission was accepted without a job id; it is not submitted again`);
      }
      await deps.db
        .update(workingSetJob)
        .set({
          jobId: posted.value.jobId,
          ...(posted.value.ready ? { answer: posted.value.ready } : {}),
          updatedAt: new Date(),
        })
        .where(eq(workingSetJob.id, rowId));
      submitted++;
    }
    const left = await remainingCounts(deps.db, set.id, sources, deps.identity, request.want);
    report.workingSet = {
      key,
      ...(await membersCount(deps.db, set.id)),
      submitted,
      remainingToSubmit: left.remainingToSubmit,
      remainingToResolve: left.remainingToResolve,
      pendingCollect: await pendingCollect(deps.db, set.id),
      ...(request.dryRun
        ? {
            wouldResolve,
            resolutionCost: { amount: wouldResolve * people.resolveCost.amount, unit: people.resolveCost.unit },
          }
        : { resolved }),
    };
    report.spent = total(resolutionCosts);
  } catch (thrown) {
    if (!request.dryRun) await releaseSpend(deps.db, set.id, open.id).catch(() => {});
    if (!(thrown instanceof Stop) && !(thrown instanceof Refused)) return fell(open, deps, report, thrown);
    report.stoppedBy = thrown.message;
    report.status = "failed";
    const left = await remainingCounts(deps.db, set.id, sources, deps.identity, request.want);
    report.workingSet = {
      key,
      ...(await membersCount(deps.db, set.id)),
      submitted,
      remainingToSubmit: left.remainingToSubmit,
      remainingToResolve: left.remainingToResolve,
      pendingCollect: await pendingCollect(deps.db, set.id),
      ...(request.dryRun ? {} : { resolved }),
    };
    report.spent = total(resolutionCosts);
  }
  if (!request.dryRun) await releaseSpend(deps.db, set.id, open.id).catch(() => {});
  report.protectionHits = hitsOf?.() ?? [];
  return close(open, deps, report);
}

/** Collect: GET each recorded job and write what came back. Spends nothing. */
export async function collectWorkingSet(deps: SourceDeps, request: CompleteRequest): Promise<SourceReport> {
  const now = deps.now ?? (() => new Date());
  const { targets, crm, sources } = bound(deps);
  checkRequest(request);
  const key = request.key.trim();
  const set = await readWorkingSet(deps.db, key);
  if (!set) throw new Refused(`no working set ${key} is on record`);
  const waiting = (await jobsOf(deps.db, set.id)).filter((j) => j.jobId && !j.collectedRunId);
  if (waiting.length === 0) throw new Refused(`no job of working set ${key} is waiting to be collected`);

  const open: OpenRun = await openRun(deps.db, {
    processKey: COLLECT,
    trigger: request.trigger,
    actor: request.actor,
    ...(request.actorLabel ? { actorLabel: request.actorLabel } : {}),
    dryRun: request.dryRun,
  });
  const report = emptyReport(open.id, request.dryRun);
  const note = noter(deps.db, open.id, report);
  const allCosts: PersonPass["allCosts"] = [];
  const excludedCosts: PersonPass["excludedCosts"] = [];
  let hitsOf: Protection["hits"] | undefined;
  let collected = 0;

  const answeredFor = async (memberId: string, personId?: string) => {
    if (request.dryRun) return;
    await deps.db
      .update(workingSetMember)
      .set({
        completedRunId: open.id,
        ...(personId ? { personId } : {}),
        actorType: request.actor.type,
        actorId: request.actor.id ?? null,
        runId: open.id,
        updatedAt: new Date(),
      })
      .where(eq(workingSetMember.id, memberId));
    collected++;
  };

  try {
    const protection = await protectionFor(deps, targets, request.protectedMaxAgeMinutes, now, report, open.context);
    hitsOf = protection.hits;
    const pass: PersonPass = { deps, ctx: open.context, want: request.want, dryRun: request.dryRun, sources, crm, protection, report, note, allCosts, excludedCosts };
    const pending = await toComplete(deps.db, set.id);
    const byMember = new Map(pending.map((m) => [m.memberId, m]));
    const companyRows = new Map<string, Someone["companyRow"]>();

    for (const job of waiting) {
      const m = byMember.get(job.memberId);
      if (!m) {
        if (!request.dryRun) await deps.db.update(workingSetJob).set({ collectedRunId: open.id, updatedAt: new Date() }).where(eq(workingSetJob.id, job.id));
        continue;
      }
      const source = sources[job.sourceIndex];
      if (!source || !job.jobId) continue;
      const found = m.person ? normalizeIdentity(m.person, deps.identity) : null;
      if (!found) continue;

      let completion: Completion;
      if (job.answer) {
        completion = job.answer as Completion;
      } else {
        const reading = await source.adapter.read(job.jobId, { identity: found, want: request.want }, open.context);
        if (!reading.ok) throw new Stop(`enrichment stopped at ${source.provider}: ${reading.error.code}: ${reading.error.message}`);
        if ("pending" in reading.value) continue;
        completion = reading.value;
        if (!request.dryRun) await deps.db.update(workingSetJob).set({ answer: completion, updatedAt: new Date() }).where(eq(workingSetJob.id, job.id));
      }

      const prior = (await jobsOf(deps.db, set.id)).filter((j) => j.memberId === m.memberId && j.collectedRunId);
      const identity = identityAfter(found, prior, deps.identity);
      const asked = missingOf(identity, request.want).filter((kind) => source.finds.includes(kind));
      const sequence = sequenceOf(source.provider, asked, identity, completion, deps.identity, request.want);
      const more = sources.slice(job.sourceIndex + 1).some((s) => sequence.ok && sequence.missing.some((kind) => s.finds.includes(kind)));

      if (sequence.ok && sequence.missing.length > 0 && more) {
        const company = { ...(m.company as Omit<TargetCompany, "attributes">), attributes: {} } as TargetCompany;
        const display = m.display ?? undefined;
        const cost = sequence.steps.flatMap((s) => (s.cost ? [{ provider: s.provider, cost: s.cost }] : []));
        allCosts.push(...cost);
        report.completions++;
        await note(
          {
            pass: "person",
            outcome: "incomplete",
            company,
            person: found,
            ...(display ? { display } : {}),
            detail: `${source.provider} found no ${sequence.missing.join(", ")}; the next source is submitted next`,
            ...(cost.length ? { cost } : {}),
          },
          m.subject,
        );
      } else {
        const company = { ...(m.company as Omit<TargetCompany, "attributes">), attributes: {} } as TargetCompany;
        const display = m.display ?? undefined;
        const host = hostOf(company.domain ?? "");
        const attested = companyIdentityOf(company, host, deps.identity);
        if (!host || "malformed" in attested) continue;
        const companyRow = companyRows.get(host) ?? {};
        companyRows.set(host, companyRow);
        const personId = await keepFromSequence(pass, { company, companyIdentity: attested.identity, found: identity, display, subject: m.subject, companyRow }, sequence);
        await answeredFor(m.memberId, personId);
      }
      if (!request.dryRun) await deps.db.update(workingSetJob).set({ collectedRunId: open.id, updatedAt: new Date() }).where(eq(workingSetJob.id, job.id));
    }
    const left = await remainingCounts(deps.db, set.id, sources, deps.identity, request.want);
    report.workingSet = {
      key,
      ...(await membersCount(deps.db, set.id)),
      collected,
      remainingToSubmit: left.remainingToSubmit,
      remainingToResolve: left.remainingToResolve,
      pendingCollect: await pendingCollect(deps.db, set.id),
    };
    report.spent = total(allCosts);
    report.spentOnExcludedPeople = total(excludedCosts);
  } catch (thrown) {
    if (!(thrown instanceof Stop)) return fell(open, deps, report, thrown);
    report.stoppedBy = thrown.message;
    report.status = report.looked.some((l) => l.outcome === "kept") ? "partial" : "failed";
    const left = await remainingCounts(deps.db, set.id, sources, deps.identity, request.want);
    report.workingSet = {
      key,
      ...(await membersCount(deps.db, set.id)),
      collected,
      remainingToSubmit: left.remainingToSubmit,
      remainingToResolve: left.remainingToResolve,
      pendingCollect: await pendingCollect(deps.db, set.id),
    };
    report.spent = total(allCosts);
    report.spentOnExcludedPeople = total(excludedCosts);
  }
  report.protectionHits = hitsOf?.() ?? [];
  return close(open, deps, report);
}

/**
 * A person adopts an orphan job: the source holds it, the kernel does not.
 * Collect then reads that id. Submit does not POST that member.
 */
export async function adoptWorkingSetJob(
  deps: { db: Database },
  input: { key: string; memberId: string; jobId: string; trigger: Trigger; actor: { type: ActorKind; id?: string } },
): Promise<{ runId: string }> {
  const key = input.key.trim();
  const jobId = input.jobId.trim();
  if (jobId === "") throw new Refused("adopting a job names its id");
  if (input.actor.type !== "human") throw new Refused("adopting a job is a person's act");
  const set = await readWorkingSet(deps.db, key);
  if (!set) throw new Refused(`no working set ${key} is on record`);
  const pending = await toComplete(deps.db, set.id);
  const member = pending.find((m) => m.memberId === input.memberId);
  if (!member) throw new Refused(`member ${input.memberId} is not included and still to complete in working set ${key}`);
  const existing = (await jobsOf(deps.db, set.id)).filter((j) => j.memberId === input.memberId).sort(bySource);
  const openJob = existing.find((j) => j.collectedRunId === null);
  if (openJob?.jobId && openJob.jobId !== jobId) throw new Refused(`member ${input.memberId} already holds job ${openJob.jobId}`);

  const open = await openRun(deps.db, { processKey: ADOPT, trigger: input.trigger, actor: input.actor, dryRun: false });
  try {
    if (openJob) {
      await deps.db
        .update(workingSetJob)
        .set({ jobId, idMissing: false, actorType: input.actor.type, actorId: input.actor.id ?? null, runId: open.id, updatedAt: new Date() })
        .where(eq(workingSetJob.id, openJob.id));
    } else {
      await deps.db.transaction(async (tx) => {
        await tx.insert(workingSetJob).values({
          workingSetId: set.id,
          memberId: input.memberId,
          sourceIndex: existing.length,
          jobId,
          actorType: input.actor.type,
          actorId: input.actor.id ?? null,
          runId: open.id,
        });
      });
    }
    await open.finish({ status: "succeeded" });
    return { runId: open.id };
  } catch (thrown) {
    await open.finish({ status: "failed", error: thrown instanceof Error ? thrown.message.slice(0, 500) : String(thrown) }).catch(() => {});
    throw thrown;
  }
}

/** Abandon an orphan run, and release the spend it held on a set. */
export async function abandonOrphanRun(db: Database, input: { runId: string; reason: string; actor: { type: ActorKind; id?: string } }): Promise<void> {
  if (input.actor.type !== "human") throw new Refused("abandoning a run is a person's act");
  try {
    await abandonRun(db, { runId: input.runId, reason: input.reason });
  } catch (thrown) {
    throw new Refused(thrown instanceof Error ? thrown.message : String(thrown));
  }
  await db.delete(workingSetSpend).where(eq(workingSetSpend.runId, input.runId));
}
