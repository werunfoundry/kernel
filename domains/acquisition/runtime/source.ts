/**
 * acquisition/runtime — the sourcing path (decision 0031).
 *
 * From the target list's companies to people worth contacting, with their
 * keys, recorded — and everyone excluded on the way, with why. It enrols
 * nobody and writes nothing to a provider. Finding people and completing
 * them both spend (0103). A rehearsal does not call the people source.
 *
 * In this order, because each step is what decides whether the next one is
 * paid for:
 *
 * 1. **Protection**, read whole and fresh (0019). Unreadable stops the run.
 * 2. **The company pass**, before any search credit is spent, and only as far as the
 *    run needs (decision 0043): candidates are read in batches of twenty,
 *    skipping what a previous live run already examined, and skipping a host
 *    this run has already taken — two rows of one host are one company, as
 *    the cursor already treats them; a protected company, or one the CRM
 *    already knows, is excluded, and its people are never looked up. The
 *    pass stops once enough companies survive for `maxPeople` at
 *    `peoplePerCompany`, with a margin, or when the candidates run out, and
 *    says which. A CRM that cannot answer stops the run here — before any
 *    search credit is spent, not halfway through.
 * 3. **People**, from the people source, up to the run's ceiling.
 * 4. **Completion**, through the enrichment sources in sequence (0030). Each
 *    person completed counts against `maxPeople`, which is required: a paid
 *    path has no default ceiling.
 * 5. **The person pass, on the completed identity**: protection again, the
 *    CRM by address, the global opt-out. A person found by a people source
 *    usually has no address, so before completion these checks would run and
 *    conclude nothing; after it, they check the identity that would be
 *    contacted. A person left with no address is excluded, since neither
 *    check can say anything about them (0030: a check that cannot conclude
 *    is worse than none).
 * 6. **Recording** the kept person by the keys the completion attested.
 *
 * A paid source that could not look for a reason that is not the person's —
 * unauthorized, rate limited, unavailable — stops the run, with its message,
 * which names the job when there is one. The next person is not tried: the
 * same failure would spend again for nothing. Nothing is retried.
 *
 * Every company and person looked at gets a row in `sourcing_result`, kept
 * or excluded, dry run or not — **except when the company pass fails**: its
 * rows are written only once it has finished, so a CRM that cannot answer
 * leaves no company row at all, rather than a partial set that would read as
 * a complete pass (0043). A dry run writes its run and those rows, and
 * nothing else: no person, no company, and no paid submission — a completion
 * stopped by the dry run is `simulated`, and nothing after it is decided.
 * Rows from live runs are the cursor: what they examined is not asked about
 * again (0043).
 *
 * **A find stops before completion** (decision 0100). Steps 1 to 3 run as
 * above, the free exclusions too; each person past them is written `found`,
 * not completed, and a live find makes a working set of them. Finding still
 * spends (0103). The cursor
 * advances all the same: examining is a fact. `completeWorkingSet` is the
 * second half: it pays for the members still included, and runs steps 4 to
 * 6 on them, without the company pass, the cursor or the target list's
 * candidates. Completing a working set submits, then collects (0101):
 * `completeWorkingSet` refuses, and the two acts live in `complete.ts`.
 */

import { createHash } from "node:crypto";

import { and, asc, eq, ne, sql } from "drizzle-orm";

import type { CallContext } from "@werunfoundry/core/contracts/types";
import { run as runTable } from "@werunfoundry/core/db/schema";
import type { Identity, IdentityVocabulary } from "@werunfoundry/core/identity";
import { checkIdentity, hostOf, normalizeIdentity } from "@werunfoundry/core/identity";
import type { Fingerprinter } from "@werunfoundry/core/runtime/fingerprint";
import type { Registry } from "@werunfoundry/core/runtime/resolve";
import type { ActorKind, Database, OpenRun, RunSummary, Trigger } from "@werunfoundry/core/runtime/run";
import { openRun } from "@werunfoundry/core/runtime/run";
import type { Crm, CrmCompany } from "@werunfoundry/relations/contracts/crm";
import type { Cost, Enrichment, KeyStatus, SequenceStep } from "@werunfoundry/relations/contracts/enrichment";
import { completeInSequence } from "@werunfoundry/relations/contracts/enrichment";
import type { PeopleSource } from "@werunfoundry/relations/contracts/people-source";
import { readObjection, recordCompany, recordPerson } from "@werunfoundry/relations/runtime/record";

import type { TargetCompany, TargetList, TargetQuery } from "../contracts/target-list.js";
import { sourcingResult, workingSetMember } from "../db/schema.js";
import { readAcknowledged } from "./acknowledge.js";
import type { Protection } from "./protection.js";
import { ancestry, isHost, readProtection } from "./protection.js";
import type { Predicate } from "./working-set.js";
import { dropWorkingSet, makeWorkingSet, predicateOf, readWorkingSet, Refused, toComplete } from "./working-set.js";

/** The contract names this path asks the registry for. */
export const SOURCING_CONTRACTS = { targetList: "target_list", peopleSource: "people_source", enrichment: "enrichment", crm: "crm" } as const;

export type Outcome = "kept" | "protected" | "unreadable_key" | "off_target" | "known_to_crm" | "opted_out" | "duplicate" | "incomplete" | "unreachable" | "not_reached" | "simulated" | "found";

/** What the people source showed of a person, for a reader: never matched on. */
export type Display = { fullName?: string; title?: string };

export interface SourceRequest {
  query?: TargetQuery;
  /** How many people to look up at each company. */
  peoplePerCompany?: number;
  /**
   * The most people this run completes — and so may pay for. Required:
   * there is no default number of paid lookups.
   */
  maxPeople: number;
  /** The key kinds a kept person must have — `["email"]` for an email campaign. */
  want: string[];
  /** As for enrolment: how old the protected set may be, in minutes. */
  protectedMaxAgeMinutes: number;
  dryRun: boolean;
  trigger: Trigger;
  actor: { type: ActorKind; id?: string };
  /** Verified operator label on attested acts (0099). */
  actorLabel?: string;
  /**
   * A find (decision 0100): stop before completion, write each person past
   * the free exclusions `found`, and, live, make the working set `key` of
   * them, with `predicate` applied at the door. A dry find makes no set.
   * Absent, the full pass. `maxPeople` then bounds the people found.
   */
  find?: { key: string; description?: string; predicate?: Predicate };
  /**
   * The host's completion ceiling (0100). A live find that would leave more
   * members included than this refuses and keeps no set — so the operator
   * learns before filtering, not at complete. Absent, the find does not
   * check (a terminal complete names its own --max-people).
   */
  completeCeiling?: number;
  /**
   * The host's find ceiling (0103): billed search results, each search
   * rounded up to the page the adapter declared. A live run without it
   * refuses. The call cannot raise it. A rehearsal does not need it.
   */
  findCeiling?: number;
}

export interface Looked {
  pass: "company" | "person";
  outcome: Outcome;
  company: TargetCompany;
  /** The person, as completed when completion ran; absent for a whole company. */
  person?: Identity;
  /** What the people source showed of them, when it showed something. */
  display?: Display;
  detail: string;
  /** What the provider said about keys it added, for a completed person. */
  said?: KeyStatus[];
  /** What completing this person cost, per source. */
  cost?: { provider: string; cost: Cost }[];
  /** The recorded person, for a kept one in a live run. */
  personId?: string;
}

export interface SourceReport {
  runId: string;
  dryRun: boolean;
  /** "succeeded", "partial" (stopped after keeping someone), or "failed". */
  status: "succeeded" | "partial" | "failed";
  stoppedBy?: string;
  /** Distinct protected accounts (decision 0033); `protectedRows` counts the source's rows. */
  protectedAccounts: number;
  protectedRows: number;
  /**
   * What protection matched on, and the acknowledged customers it could not
   * protect (0034). Absent when the run stopped before protection was read.
   */
  protection?: Pick<Protection, "surface" | "unkeyedRowsOfCoveredCustomers" | "uncovered">;
  /**
   * For each protected entry that matched, how many distinct candidates it
   * excluded in this run (decision 0044): the guard on the ancestor walk. An
   * entry excluding far more than its share shows here first.
   */
  protectionHits: { entry: string; candidates: number }[];
  candidates: number;
  /**
   * How far the company pass went (0043): the companies it wanted to
   * survive, those that did, how many candidates it examined, how many it
   * skipped because a previous live run had examined them, how many it
   * skipped because this run had already taken that host, and whether the
   * candidates ran out before enough survived.
   */
  companyPass: {
    wanted: number;
    survived: number;
    examined: number;
    skippedAsExamined: number;
    skippedAsDuplicate: number;
    exhausted: boolean;
  };
  /** Every company and person looked at, in order. */
  looked: Looked[];
  /** People searches made, one per company sourced. */
  peopleSearches: number;
  /** People taken under the ceiling — `maxPeople` bounds this number. */
  peopleTaken: number;
  /** People at least one enrichment source was asked about: each one could be paid for. */
  completions: number;
  /** What finding, resolution and completion cost in all, per provider and unit (0103, 0104). */
  spent: { provider: string; amount: number; unit: string }[];
  /** What finding billed, as the people source counted it (0103). */
  findCost: number;
  /**
   * What a rehearsal would ask of the people source, without searching
   * (0103). Absent on a live run.
   */
  rehearsal?: {
    companies: string[];
    billedResults: number;
    cost: { amount: number; unit: string };
  };
  /**
   * What the company pass spared, by not looking at excluded companies'
   * people: one search each, and at most `peoplePerCompany` completions each.
   */
  avoidedByCompanyPass: { companies: number; peopleSearches: number; completionsAtMost: number };
  /** People excluded before completion — a duplicate, an address already protected — each one completion not paid for. */
  avoidedBeforeCompletion: number;
  /**
   * What was spent completing people then excluded — by the person pass, or
   * for want of the key asked for. The person pass can only run once an
   * address exists, so what it excludes was already paid for; this says how
   * much.
   */
  spentOnExcludedPeople: { provider: string; amount: number; unit: string }[];
  /**
   * The working set a live find made, or the one a submit or a collect
   * acted on (0100, 0101). `included`, `setAside` and `completed` are the
   * set as it stands: `completed` is included members a completion
   * answered for, the same count `listWorkingSets` returns. `submitted`
   * and `collected` are what this call did. The two are not the same
   * number, and they do not share a name.
   */
  workingSet?: {
    key: string;
    included: number;
    setAside: number;
    completed?: number;
    submitted?: number;
    collected?: number;
    remainingToSubmit?: number;
    /** Members still to submit whose handle is not yet committed (0104). */
    remainingToResolve?: number;
    pendingCollect?: number;
    /** Handles this submit resolved and committed. Absent on a dry run. */
    resolved?: number;
    /** Handles a dry submit would resolve. Absent on a live run. */
    wouldResolve?: number;
    /** What those resolutions would cost. Absent on a live run. */
    resolutionCost?: { amount: number; unit: string };
  };
  /** Whether the run row was closed with this outcome. */
  recorded: boolean;
}

export interface SourceDeps {
  db: Database;
  registry: Registry;
  identity: IdentityVocabulary;
  /** What the one reader recognises the register's entries with (0055): boot's. */
  fingerprints: Fingerprinter;
  now?: () => Date;
  /**
   * What Finish gets as `summary` (0091). Default: the report's counts.
   * The counter-witness replaces this with a function that returns nothing,
   * so the column stays null and the test sees that the write was this call.
   */
  summaryOf?: (report: SourceReport) => RunSummary | undefined;
}

export class Stop extends Error {}

/**
 * What is kept of a sentence the run records — a stop, an exclusion's
 * detail. Long enough for a provider's answer quoted verbatim (a 429 with
 * its headers and body); a bound, not a summary, and it says when it cut.
 */
const RECORDED = 8_000;
const bounded = (s: string) => (s.length <= RECORDED ? s : `${s.slice(0, RECORDED)} …(cut at ${RECORDED} characters)`);

const keysOf = (p: Identity) => p.keys.map((k) => `${k.kind}:${k.network ?? ""}:${k.value}`).sort();
export const subjectOfPerson = (p: Identity) => `person:${createHash("sha256").update(keysOf(p).join("\n")).digest("hex").slice(0, 32)}`;
const subjectOfCompany = (c: TargetCompany) => `company:${c.domain ?? c.externalId ?? c.name ?? JSON.stringify(c)}`;

function total(costs: { provider: string; cost: Cost }[]) {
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
 * The domains of a person's addresses that are not at the targeted company
 * — neither its domain nor under it, by the walk protection uses (0045).
 * Every address counts: whatever contacts the person later may use any of
 * them. Empty when all are at the company.
 */
export function addressesElsewhere(addresses: readonly string[], targetHost: string): string[] {
  const elsewhere = addresses.map((a) => hostOf(a.split("@")[1] ?? "")).filter((h) => !(isHost(h) && ancestry(h).includes(targetHost)));
  return [...new Set(elsewhere)];
}

/** Candidates read per batch of the company pass (0043). */
export const COMPANY_BATCH = 20;

/**
 * The companies a run wants to survive the company pass (0043): what the
 * ceiling needs at `perCompany` people each, plus a quarter of that again,
 * at least one — a surviving company may yield nobody, or only people the
 * person pass excludes.
 */
export function companiesWanted(maxPeople: number, perCompany: number): number {
  const need = Math.ceil(maxPeople / perCompany);
  return need + Math.max(1, Math.ceil(need / 4));
}

/**
 * Counts the sourcing report already computed, for `core.run.summary` (0091).
 * Numbers only — `companyPass.exhausted` is a boolean and stays off the row.
 * `kept` is every person outcome that would contact (`kept` live, `simulated`
 * dry), so `kept / candidates` sizes the next run either way.
 */
export function sourcingRunSummary(report: SourceReport): RunSummary {
  const kept = report.looked.filter(
    (l) => l.pass === "person" && (l.outcome === "kept" || l.outcome === "simulated"),
  ).length;
  // A find's people are found, not kept (0100); a full pass has none, and its summary is as it was.
  const found = report.looked.filter((l) => l.outcome === "found").length;
  return {
    candidates: report.candidates,
    kept,
    ...(found > 0 ? { found } : {}),
    companyPass: {
      wanted: report.companyPass.wanted,
      survived: report.companyPass.survived,
      examined: report.companyPass.examined,
      skippedAsExamined: report.companyPass.skippedAsExamined,
      skippedAsDuplicate: report.companyPass.skippedAsDuplicate,
    },
    peopleSearches: report.peopleSearches,
    peopleTaken: report.peopleTaken,
    completions: report.completions,
    ...(report.findCost > 0 ? { findCost: report.findCost } : {}),
    ...(report.rehearsal ? { billedResults: report.rehearsal.billedResults, rehearsalCost: report.rehearsal.cost.amount } : {}),
    ...(typeof report.workingSet?.resolved === "number" ? { resolved: report.workingSet.resolved } : {}),
    ...(typeof report.workingSet?.wouldResolve === "number" ? { wouldResolve: report.workingSet.wouldResolve } : {}),
  };
}

/**
 * What a run looked at, without the keys (0031). `get_run` already returns
 * the counts; this is the reason each exclusion carries. At most 100, in
 * the order the run wrote them. Absent when the run is not there.
 */
export interface LookedRead {
  pass: string;
  outcome: string;
  detail: string;
  fullName: string | null;
  title: string | null;
  companyDomain: string | null;
  companyName: string | null;
}

export async function lookedOf(db: Database, runId: string): Promise<LookedRead[] | undefined> {
  const [row] = await db.select({ id: runTable.id }).from(runTable).where(eq(runTable.id, runId));
  if (!row) return undefined;
  const rows = await db
    .select({
      pass: sourcingResult.pass,
      outcome: sourcingResult.outcome,
      detail: sourcingResult.detail,
      display: sourcingResult.display,
      company: sourcingResult.company,
    })
    .from(sourcingResult)
    .where(eq(sourcingResult.runId, runId))
    .orderBy(asc(sourcingResult.createdAt), asc(sourcingResult.id))
    .limit(100);
  return rows.map(({ display, company, ...l }) => {
    const c = company as { domain?: string; name?: string };
    return { ...l, fullName: display?.fullName ?? null, title: display?.title ?? null, companyDomain: c.domain ?? null, companyName: c.name ?? null };
  });
}

/**
 * The cursor (0043): every domain a previous live run examined — any row but
 * `not_reached`, which the ceiling stopped before examining. A dry run's rows
 * do not count: what it decided is not acted on. A set, not a position: a
 * target list's order and page tokens do not outlive a run.
 */
async function examinedBefore(db: Database): Promise<Set<string>> {
  const domain = sql<string | null>`${sourcingResult.company}->>'domain'`;
  const rows = await db
    .selectDistinct({ domain })
    .from(sourcingResult)
    .innerJoin(runTable, eq(runTable.id, sourcingResult.runId))
    .where(and(eq(runTable.dryRun, false), ne(sourcingResult.outcome, "not_reached")));
  return new Set(rows.flatMap((r) => (r.domain ? [hostOf(r.domain)] : [])).filter((h) => h !== ""));
}

const costsOf = (steps: SequenceStep[]) => steps.flatMap((s) => (s.cost ? [{ provider: s.provider, cost: s.cost }] : []));

/**
 * What the CRM knows of each domain — in as few requests as its adapter
 * allows, and one domain at a time from an adapter that cannot answer for
 * several. Any failure stops the run before anything is spent, and so does
 * an answer that leaves a domain out: unanswered is not unknown.
 */
async function knownToCrm(crm: Crm, hosts: string[], ctx: CallContext): Promise<ReadonlyMap<string, CrmCompany | null>> {
  const stop = (why: string) => new Stop(`the CRM could not be read, so nothing was spent: ${why}`);
  if (hosts.length === 0) return new Map();
  if (crm.findCompaniesByDomains) {
    const answer = await crm.findCompaniesByDomains(hosts, ctx);
    if (!answer.ok) throw stop(`${answer.error.code}: ${answer.error.message}`);
    const unanswered = hosts.filter((h) => answer.value.get(h) === undefined);
    if (unanswered.length > 0) throw stop(`it gave no answer for ${unanswered.join(", ")}`);
    return answer.value;
  }
  const known = new Map<string, CrmCompany | null>();
  for (const host of hosts) {
    const one = await crm.findCompanyByDomain(host, ctx);
    if (!one.ok) throw stop(`${one.error.code}: ${one.error.message}`);
    known.set(host, one.value);
  }
  return known;
}

export function emptyReport(runId: string, dryRun: boolean): SourceReport {
  return {
    runId,
    dryRun,
    status: "succeeded",
    protectedAccounts: 0,
    protectedRows: 0,
    candidates: 0,
    companyPass: { wanted: 0, survived: 0, examined: 0, skippedAsExamined: 0, skippedAsDuplicate: 0, exhausted: false },
    protectionHits: [],
    looked: [],
    peopleSearches: 0,
    peopleTaken: 0,
    completions: 0,
    spent: [],
    findCost: 0,
    avoidedByCompanyPass: { companies: 0, peopleSearches: 0, completionsAtMost: 0 },
    avoidedBeforeCompletion: 0,
    spentOnExcludedPeople: [],
    recorded: false,
  };
}

export type Note = (l: Looked, subject: string) => Promise<void>;

/** Kept in the report and in `sourcing_result`, dry run or not. */
export function noter(db: Database, runId: string, report: SourceReport): Note {
  return async (l, subject) => {
    report.looked.push(l);
    await db
      .insert(sourcingResult)
      .values({
        runId,
        pass: l.pass,
        outcome: l.outcome,
        detail: bounded(l.detail),
        ...(l.person ? { person: l.person } : {}),
        // The company's keys too: an enrolment reading this run back checks
        // protection again, and matches on the company id as well as the
        // domain (decision 0033).
        company: {
          ...(l.company.domain ? { domain: l.company.domain } : {}),
          ...(l.company.externalId ? { externalId: l.company.externalId } : {}),
          ...(l.company.name ? { name: l.company.name } : {}),
          ...(l.company.identity ? { identity: l.company.identity } : {}),
        },
        ...(l.personId ? { personId: l.personId } : {}),
        ...(l.said ? { said: l.said } : {}),
        ...(l.cost ? { cost: l.cost } : {}),
        ...(l.display ? { display: l.display } : {}),
        subject,
      })
      .onConflictDoNothing({ target: [sourcingResult.runId, sourcingResult.subject] });
  };
}

/** The name and title a people source showed, and nothing else it may carry. */
function displayOf(d: { fullName?: string; title?: string } | undefined): Display | undefined {
  const shown: Display = {
    ...(typeof d?.fullName === "string" && d.fullName.trim() ? { fullName: d.fullName.trim() } : {}),
    ...(typeof d?.title === "string" && d.title.trim() ? { title: d.title.trim() } : {}),
  };
  return Object.keys(shown).length > 0 ? shown : undefined;
}

/**
 * The company as the run hands it to a people source and records it: its
 * domain, as a host, with the other keys the target list attested (0024,
 * 0029). A key the vocabulary refuses is not passed on as if it were good.
 */
export function companyIdentityOf(company: TargetCompany, host: string, vocabulary: IdentityVocabulary): { identity: Identity } | { malformed: string } {
  const identity = normalizeIdentity(
    { subject: "company", keys: [{ kind: "domain", value: host }, ...(company.identity?.keys.filter((k) => k.kind !== "domain") ?? [])] },
    vocabulary,
  );
  const malformed = checkIdentity(identity, vocabulary).filter((i) => i.severity === "error");
  return malformed.length > 0 ? { malformed: malformed.map((i) => i.message).join("; ") } : { identity };
}

/** Protection, read whole and fresh (0019); unreadable stops the run. */
export async function protectionFor(deps: SourceDeps, targets: TargetList, maxAgeMinutes: number, now: () => Date, report: SourceReport, ctx: CallContext): Promise<Protection> {
  // The customers a person acknowledged as uncovered (0034): read here,
  // never written by a run.
  const acknowledged = await readAcknowledged(deps.db);
  const read = await readProtection(targets, { maxAgeMinutes, now: now(), acknowledged }, ctx);
  if (!read.ok) {
    report.protectedAccounts = read.accounts;
    report.protectedRows = read.rows;
    throw new Stop(read.stop);
  }
  const protection = read.protection;
  report.protectedAccounts = protection.accounts;
  report.protectedRows = protection.rows;
  report.protection = { surface: protection.surface, unkeyedRowsOfCoveredCustomers: protection.unkeyedRowsOfCoveredCustomers, uncovered: protection.uncovered };
  return protection;
}

/** What steps 4 to 6 need of the run they are in: a full pass's, or a completion's (0100). */
export interface PersonPass {
  deps: SourceDeps;
  ctx: CallContext;
  want: string[];
  dryRun: boolean;
  sources: Parameters<typeof completeInSequence>[0];
  crm: Crm;
  protection: Protection;
  report: SourceReport;
  note: Note;
  allCosts: { provider: string; cost: Cost }[];
  excludedCosts: { provider: string; cost: Cost }[];
}

export interface Someone {
  company: TargetCompany;
  companyIdentity: Identity;
  /** As found, before completion. */
  found: Identity;
  display: Display | undefined;
  subject: string;
  /** The company's recorded row, shared by everyone recorded there in this run. */
  companyRow: { row?: { id: string } | { conflict: string } };
}

/**
 * Steps 4 to 6 for one person: completion, the person pass on the completed
 * identity, and recording. The recorded person, when kept by a live run.
 * `answered` is called once a completion has answered for the person, or
 * refused them for a reason that is theirs: from then on they were looked
 * at, and paying again would buy the same answer.
 */
export async function completeAndKeep(p: PersonPass, s: Someone, answered: () => void = () => {}): Promise<string | undefined> {
  const completed = await completeInSequence(p.sources, { identity: s.found, want: p.want }, p.deps.identity, p.ctx);
  return keepFromSequence(p, s, completed, answered);
}

/** Steps 5 and 6 once a completion has answered: the person pass, and recording. */
export async function keepFromSequence(
  p: PersonPass,
  s: Someone,
  completed: Awaited<ReturnType<typeof completeInSequence>>,
  answered: () => void = () => {},
): Promise<string | undefined> {
  const { company, found, subject } = s;
  const shown = s.display ? { display: s.display } : {};
  // Asked: a step was recorded, or a source failed. A person who already
  // had every key wanted was asked of nobody, and cost nothing.
  if (completed.steps.length > 0 || !completed.ok) p.report.completions++;
  const cost = costsOf(completed.steps);
  p.allCosts.push(...cost);
  const spent = cost.length > 0 ? { cost } : {};
  if (!completed.ok) {
    const e = completed.error;
    await p.note({ pass: "person", outcome: "unreachable", company, person: found, ...shown, detail: `${completed.provider} could not look: ${e.code}: ${e.message}`, ...spent }, subject);
    // The person's problem, or the provider's. Only the first lets the
    // run go on: the others would fail — and spend — the same way.
    if (e.code === "invalid" || e.code === "not_found") {
      answered();
      return undefined;
    }
    throw new Stop(`enrichment stopped at ${completed.provider}: ${e.code}: ${e.message}`);
  }
  answered();
  const person = completed.identity;
  const said = completed.steps.flatMap((st) => st.said ?? []);
  const what = { person, ...shown, ...spent, ...(said.length ? { said } : {}) };
  if (completed.missing.length > 0) {
    const simulated = completed.steps.some((st) => st.outcome === "simulated");
    await p.note(
      {
        pass: "person",
        outcome: simulated ? "simulated" : "incomplete",
        company,
        detail: simulated
          ? "a dry run: the paid completion was not submitted, and nothing after it was decided"
          : `no ${completed.missing.join(", ")} found (${completed.steps.map((st) => `${st.provider}: ${st.outcome}`).join("; ") || "no source finds it"})`,
        ...what,
      },
      subject,
    );
    if (!simulated) p.excludedCosts.push(...cost);
    return undefined;
  }

  // The person pass, on the identity that would be contacted.
  const excludeAfter = async (outcome: Outcome, detail: string) => {
    p.excludedCosts.push(...cost);
    await p.note({ pass: "person", outcome, company, detail, ...what }, subject);
  };
  const addresses = person.keys.filter((k) => k.kind === "email").map((k) => k.value);
  if (addresses.length === 0) {
    await excludeAfter("unreachable", "no address: neither protection nor the CRM can say anything about this person");
    return undefined;
  }
  if (p.protection.person(person)) {
    await excludeAfter("protected", "an address completion gave it is on a protected domain");
    return undefined;
  }
  // Every address at the company that was targeted — its domain or under
  // it, by the walk protection uses (0045). A person whose address is
  // elsewhere is excluded, never filed under the company it names.
  const target = hostOf(company.domain ?? "");
  const elsewhere = addressesElsewhere(addresses, target);
  if (elsewhere.length > 0) {
    await excludeAfter("off_target", `its address is at ${elsewhere.join(", ")}, not at ${target}, the company targeted`);
    return undefined;
  }
  let knownAs: string | undefined;
  for (const address of addresses) {
    const known = await p.crm.findPersonByEmail(address, p.ctx);
    if (!known.ok) {
      await excludeAfter("unreachable", `the CRM could not be read: ${known.error.code}: ${known.error.message}`);
      throw new Stop(`the CRM could not be read: ${known.error.code}: ${known.error.message}`);
    }
    if (known.value) {
      knownAs = known.value.ref.externalId;
      break;
    }
  }
  if (knownAs !== undefined) {
    await excludeAfter("known_to_crm", `known to the CRM as ${knownAs}`);
    return undefined;
  }
  // Through the one reader (0055): it spares a payment, and never stands
  // in for the read at contact.
  const objection = await readObjection(p.deps.db, p.deps.fingerprints, { identity: person });
  if (objection.answer === "cannot_answer" && objection.stops) throw new Stop(`the objection cannot be read: ${objection.why}`);
  if (objection.answer === "cannot_answer") {
    await excludeAfter("unreachable", `the registry cannot tell who this is: ${objection.why}`);
    return undefined;
  }
  if (objection.answer === "objected") {
    await excludeAfter("opted_out", objection.by === "record" ? "opted out" : "objected before an erasure; the register holds it");
    return undefined;
  }

  if (p.dryRun) {
    await p.note({ pass: "person", outcome: "kept", company, detail: "kept; a dry run records nobody", ...what }, subject);
    return undefined;
  }
  s.companyRow.row ??= await recordCompany(p.deps.db, s.companyIdentity, company.name ? { name: company.name } : {});
  if ("conflict" in s.companyRow.row) {
    await excludeAfter("unreachable", `the recorded companies disagree about this one: ${s.companyRow.row.conflict}`);
    return undefined;
  }
  const written = await recordPerson(p.deps.db, person, {
    ...(s.display?.fullName ? { fullName: s.display.fullName } : {}),
    companyId: s.companyRow.row.id,
  });
  if ("conflict" in written) {
    await excludeAfter("unreachable", `the registry cannot tell who this is: ${written.conflict}`);
    return undefined;
  }
  await p.note({ pass: "person", outcome: "kept", company, detail: "kept and recorded", personId: written.id, ...what }, subject);
  return written.id;
}

/** Closes the run with the report's outcome and counts (0091); says so when it cannot. */
export async function close(open: OpenRun, deps: SourceDeps, report: SourceReport): Promise<SourceReport> {
  try {
    const summary = (deps.summaryOf ?? sourcingRunSummary)(report);
    await open.finish(
      report.status === "succeeded"
        ? { status: "succeeded", ...(summary !== undefined ? { summary } : {}) }
        : { status: report.status, error: bounded(report.stoppedBy ?? ""), ...(summary !== undefined ? { summary } : {}) },
    );
    report.recorded = true;
  } catch (error) {
    report.stoppedBy = `${report.stoppedBy ? `${report.stoppedBy}; ` : ""}the run could not be closed: ${(error as Error).message.split("\n")[0]}`;
  }
  return report;
}

/** A fault, not a stop: the run is closed as failed, with what was true when it fell, and the fault goes on. */
export async function fell(open: OpenRun, deps: SourceDeps, report: SourceReport, thrown: unknown): Promise<never> {
  const summary = (deps.summaryOf ?? sourcingRunSummary)(report);
  await open
    .finish({
      status: "failed",
      error: bounded(thrown instanceof Error ? thrown.message : String(thrown)),
      ...(summary !== undefined ? { summary } : {}),
    })
    .catch(() => {});
  throw thrown;
}

export async function source(deps: SourceDeps, request: SourceRequest): Promise<SourceReport> {
  const now = deps.now ?? (() => new Date());
  const targets = deps.registry.get(SOURCING_CONTRACTS.targetList) as TargetList | undefined;
  const people = deps.registry.get(SOURCING_CONTRACTS.peopleSource) as PeopleSource | undefined;
  const crm = deps.registry.get(SOURCING_CONTRACTS.crm) as Crm | undefined;
  const sources = deps.registry.sequence<Enrichment>(SOURCING_CONTRACTS.enrichment);
  // Configuration, checked before a run is opened. The CRM is not optional:
  // without it, "unknown to the CRM" would be assumed, not read.
  if (!targets) throw new Error(`no adapter is bound to "${SOURCING_CONTRACTS.targetList}"`);
  if (!people) throw new Error(`no adapter is bound to "${SOURCING_CONTRACTS.peopleSource}"`);
  if (!crm) throw new Error(`no adapter is bound to "${SOURCING_CONTRACTS.crm}": the CRM is an exclusion source, and sourcing without it would contact people it knows`);
  if (sources.length === 0) throw new Error(`no adapter is bound to "${SOURCING_CONTRACTS.enrichment}"`);
  if (!Number.isInteger(request.maxPeople) || request.maxPeople < 1) throw new Error("maxPeople must be a positive whole number: there is no default number of paid lookups");
  if (request.want.length === 0) throw new Error("want must name at least one key kind a kept person must have");
  if (!(request.protectedMaxAgeMinutes > 0)) throw new Error("protectedMaxAgeMinutes must be a positive number of minutes");
  if (!Number.isInteger(people.searchPage) || people.searchPage < 1) {
    throw new Error("the people source declares no search page: a rehearsal cannot price a search, and a live run cannot bound one (0103)");
  }
  if (typeof people.searchCost?.amount !== "number" || people.searchCost.amount < 0 || !people.searchCost.unit) {
    throw new Error("the people source declares no search cost: a rehearsal cannot price a search (0103)");
  }
  // Asking for fewer than the declared page still bills the page (0103).
  // Asking for more would paginate or truncate, and the planned bill
  // would no longer be one search per company.
  const perCompany = request.peoplePerCompany ?? people.searchPage;
  if (!Number.isInteger(perCompany) || perCompany < 1) {
    throw new Refused("peoplePerCompany must be a positive whole number");
  }
  if (perCompany > people.searchPage) {
    throw new Refused(
      `peoplePerCompany is ${perCompany}, more than the page of ${people.searchPage} the people source declared: one search per company holds only up to that page (0103)`,
    );
  }
  const ceiling = request.findCeiling;
  if (!request.dryRun) {
    if (ceiling === undefined) throw new Refused("the instance names no findCeiling");
    if (!Number.isInteger(ceiling) || ceiling < 1) throw new Refused("findCeiling must be a positive whole number of billed results");
    const asked = companiesWanted(request.maxPeople, perCompany) * people.searchPage;
    if (asked > ceiling) {
      throw new Refused(
        `${asked} billed results planned from what the run asks, more than the host ceiling of ${ceiling}; the run refuses whole`,
      );
    }
  }
  // A find names its set before a run is opened, and a key already taken is
  // refused then, live or dry: the rehearsal says so too (0100).
  const find = request.find ? { ...request.find, key: request.find.key.trim(), ...(request.find.predicate ? { predicate: predicateOf(request.find.predicate) } : {}) } : undefined;
  if (find) {
    if (find.key === "") throw new Refused("a find names the working set it makes");
    const taken = await readWorkingSet(deps.db, find.key);
    if (taken) throw new Refused(`a working set ${find.key} already exists, made on ${taken.createdAt.toISOString()} by ${taken.actorId ?? "nobody named"}`);
  }

  const open: OpenRun = await openRun(deps.db, {
    processKey: "acquisition.source",
    trigger: request.trigger,
    actor: request.actor,
    ...(request.actorLabel ? { actorLabel: request.actorLabel } : {}),
    dryRun: request.dryRun,
  });
  const ctx: CallContext = open.context;
  const report = emptyReport(open.id, request.dryRun);
  const note = noter(deps.db, open.id, report);

  /** Read once protection is: what each protected entry excluded (0044). */
  let hitsOf: Protection["hits"] | undefined;
  const allCosts: { provider: string; cost: Cost }[] = [];
  const excludedCosts: { provider: string; cost: Cost }[] = [];

  try {
    /* 1. Protection ---------------------------------------------------- */

    const protection = await protectionFor(deps, targets, request.protectedMaxAgeMinutes, now, report, ctx);
    hitsOf = protection.hits;

    /* 2. The company pass, before anything is spent ----------------------- */

    const candidates = await targets.candidates(request.query ?? {}, ctx);
    if (!candidates.ok) throw new Stop(`candidates unavailable: ${candidates.error.code}: ${candidates.error.message}`);
    report.candidates = candidates.value.items.length;

    const kept: { company: TargetCompany; identity: Identity }[] = [];
    const excludeCompany = async (company: TargetCompany, outcome: Outcome, detail: string) => {
      report.avoidedByCompanyPass.companies++;
      report.avoidedByCompanyPass.peopleSearches++;
      report.avoidedByCompanyPass.completionsAtMost += perCompany;
      await note({ pass: "company", outcome, company, detail }, subjectOfCompany(company));
    };
    // Written once the pass has finished, never before: a CRM that fails in
    // a later batch leaves no company row, not a partial set (0043).
    const excluded: { company: TargetCompany; outcome: Outcome; detail: string }[] = [];

    const wanted = companiesWanted(request.maxPeople, perCompany);
    const examined = await examinedBefore(deps.db);
    // Hosts this run has already taken into a batch. The cursor is a set of
    // hosts (0043); two rows of one host in the same run are the same company.
    const seenThisRun = new Set<string>();
    const items = candidates.value.items;
    report.companyPass.wanted = wanted;
    let next = 0;
    // Batch by batch, and only while too few have survived (0043).
    while (kept.length < wanted && next < items.length) {
      const batch: TargetCompany[] = [];
      while (batch.length < COMPANY_BATCH && next < items.length) {
        const company = items[next++]!;
        const host = company.domain ? hostOf(company.domain) : "";
        if (host && examined.has(host)) {
          report.companyPass.skippedAsExamined++;
          continue;
        }
        // Compared as the host, not as the raw string (0028): a URL and a
        // bare domain of the same company are one search, and one bill.
        if (host && seenThisRun.has(host)) {
          report.companyPass.skippedAsDuplicate++;
          continue;
        }
        if (host) seenThisRun.add(host);
        batch.push(company);
      }
      report.companyPass.examined += batch.length;
      // What protection and the domain decide comes first, so that the CRM
      // is asked only about what is left of the batch, and about all of it
      // at once.
      type Pending = { company: TargetCompany } & ({ host: string } | { excluded: { outcome: Outcome; detail: string } });
      const pending = batch.map((company): Pending => {
        const verdict = protection.verdict(company);
        if (verdict === "protected") return { company, excluded: { outcome: "protected", detail: "the account is protected" } };
        // Fail closed (0044): a domain that is not a host could match nothing.
        if (verdict === "unreadable_key") return { company, excluded: { outcome: "unreadable_key", detail: `its domain is not a host that can be read: "${company.domain}"` } };
        const host = company.domain ? hostOf(company.domain) : "";
        if (!host) return { company, excluded: { outcome: "unreachable", detail: "no domain: neither the CRM nor protection can recognise it" } };
        return { company, host };
      });
      const known = await knownToCrm(crm, [...new Set(pending.flatMap((p) => ("host" in p ? [p.host] : [])))], ctx);

      for (const p of pending) {
        const { company } = p;
        if ("excluded" in p) {
          excluded.push({ company, ...p.excluded });
          continue;
        }
        const { host } = p;
        const theirs = known.get(host);
        if (theirs) {
          excluded.push({ company, outcome: "known_to_crm", detail: `known to the CRM as ${theirs.ref.externalId}` });
          continue;
        }
        const attested = companyIdentityOf(company, host, deps.identity);
        if ("malformed" in attested) {
          excluded.push({ company, outcome: "unreachable", detail: `the target list's keys for it are not valid: ${attested.malformed}` });
          continue;
        }
        kept.push({ company, identity: attested.identity });
      }
    }
    report.companyPass.survived = kept.length;
    report.companyPass.exhausted = kept.length < wanted;
    for (const e of excluded) await excludeCompany(e.company, e.outcome, e.detail);

    /* 3–6. People, completion, the person pass, recording ------------------ */

    // A rehearsal prices the searches and does not make them (0103).
    if (request.dryRun) {
      const billedResults = kept.length * people.searchPage;
      report.rehearsal = {
        companies: kept.map(({ company }) => company.domain ?? company.name ?? "a company with no domain"),
        billedResults,
        cost: { amount: billedResults * people.searchCost.amount, unit: people.searchCost.unit },
      };
    } else {
      const billedResults = kept.length * people.searchPage;
      if (billedResults > ceiling!) {
        throw new Refused(
          `${billedResults} billed results planned for the ${kept.length} companies the pass kept, more than the host ceiling of ${ceiling}; the run refuses whole`,
        );
      }
    }

    const pass: PersonPass = { deps, ctx, want: request.want, dryRun: request.dryRun, sources, crm, protection, report, note, allCosts, excludedCosts };
    let budget = request.maxPeople;
    const seen = new Set<string>();
    for (const { company, identity: companyIdentity } of request.dryRun ? [] : kept) {
      if (budget <= 0) {
        await note({ pass: "company", outcome: "not_reached", company, detail: `the run's ceiling of ${request.maxPeople} people was reached first` }, subjectOfCompany(company));
        continue;
      }
      const page = await people.peopleAt({ company: companyIdentity, limit: perCompany }, ctx);
      report.peopleSearches++;
      if (page.ok && page.value.cost) {
        allCosts.push({ provider: people.provider, cost: page.value.cost });
        report.findCost += page.value.cost.amount;
      }
      if (!page.ok) {
        await note({ pass: "company", outcome: "unreachable", company, detail: `its people could not be looked up: ${page.error.code}: ${page.error.message}` }, subjectOfCompany(company));
        continue;
      }

      // Searched and empty is still examined: without a row, the cursor would
      // not see it, and every run would search it again (0043).
      if (page.value.items.length === 0) {
        await note({ pass: "company", outcome: "kept", company, detail: "kept by the company pass; the people source found nobody there" }, subjectOfCompany(company));
        continue;
      }

      const companyRow: Someone["companyRow"] = {};
      for (const one of page.value.items.slice(0, perCompany)) {
        const found = normalizeIdentity(one.identity, deps.identity);
        const subject = subjectOfPerson(found);
        const display = displayOf(one.display);
        const exclude = (outcome: Outcome, detail: string, extra: Partial<Looked> = {}) =>
          note({ pass: "person", outcome, company, person: found, ...(display ? { display } : {}), detail, ...extra }, subject);

        if (budget <= 0) {
          await exclude("not_reached", `the run's ceiling of ${request.maxPeople} people was reached first`);
          continue;
        }
        if (seen.has(subject)) {
          report.avoidedBeforeCompletion++;
          await exclude("duplicate", "already met in this run");
          continue;
        }
        seen.add(subject);
        // Free, so asked before paying: an address the people source already
        // gave may be protected.
        if (protection.person(found)) {
          report.avoidedBeforeCompletion++;
          await exclude("protected", "an address it already had is on a protected domain; not completed");
          continue;
        }

        budget--;
        report.peopleTaken++;
        // A find stops here (0100): examined, past the free exclusions, not
        // paid for. The person stays as found, keys and display, for the
        // completion that may follow.
        if (find) {
          await note(
            {
              pass: "person",
              outcome: "found",
              company,
              person: found,
              ...(display ? { display } : {}),
              detail: request.dryRun ? "found; a dry run makes no working set, and nothing it found can be completed" : `found; a member of working set ${find.key}, not completed`,
            },
            subject,
          );
          continue;
        }
        await completeAndKeep(pass, { company, companyIdentity, found, display, subject, companyRow });
      }
    }

    // The set is made once every person is written, from what the run wrote.
    if (find && !request.dryRun) {
      const made = await makeWorkingSet(deps.db, {
        key: find.key,
        ...(find.description ? { description: find.description } : {}),
        ...(find.predicate ? { predicate: find.predicate } : {}),
        findRunId: open.id,
        actor: request.actor,
      });
      if ("conflict" in made) throw new Stop(made.conflict);
      report.workingSet = { key: find.key, included: made.included, setAside: made.setAside };
      // Refuse at the find when the host ceiling cannot cover what is included
      // (0100): complete would refuse the same numbers later; learning here
      // is before anyone filters. The set is dropped; the found rows stay.
      const ceiling = request.completeCeiling;
      if (ceiling !== undefined && made.included > ceiling) {
        await dropWorkingSet(deps.db, find.key);
        report.workingSet = undefined;
        throw new Refused(
          `${made.included} members of working set ${find.key} would be included and still to complete, more than the host ceiling of ${ceiling} completions; the set was not kept. A surface cannot submit this find; from a terminal, --submit with --max-people at least ${made.included}, or find fewer`,
        );
      }
    }
  } catch (thrown) {
    if (!(thrown instanceof Stop)) return fell(open, deps, report, thrown);
    report.stoppedBy = thrown.message;
    report.status = report.looked.some((l) => l.outcome === "kept" || l.outcome === "found") ? "partial" : "failed";
  }
  report.protectionHits = hitsOf?.() ?? [];
  report.spent = total(allCosts);
  report.spentOnExcludedPeople = total(excludedCosts);
  return close(open, deps, report);
}

export interface CompleteRequest {
  /** The working set whose included members are completed. */
  key: string;
  /**
   * The most members this completion may pay for. Required, as `maxPeople`
   * is for a full pass: at a terminal, the person's own number; on a
   * surface, the ceiling the instance names, and nothing the call says
   * (0100). More members to complete than this refuses the completion
   * whole, before a run is opened.
   */
  maxPeople: number;
  /** The key kinds a kept person must have. */
  want: string[];
  /** How old the protected set may be, in minutes: read now, not at the find. */
  protectedMaxAgeMinutes: number;
  dryRun: boolean;
  trigger: Trigger;
  actor: { type: ActorKind; id?: string };
  /** Verified operator label on attested acts (0099). */
  actorLabel?: string;
}

/**
 * Completing a working set waits no more (0101). Submit, then collect.
 */
export async function completeWorkingSet(_deps: SourceDeps, _request: CompleteRequest): Promise<SourceReport> {
  throw new Refused("completing submits, then collects (0101): submit the set, then collect it");
}

export async function membersCount(
  db: Database,
  workingSetId: string,
): Promise<{ included: number; setAside: number; completed: number }> {
  const rows = await db
    .select({
      status: workingSetMember.status,
      n: sql<number>`count(*)::int`,
      completed: sql<number>`count(*) filter (where ${workingSetMember.completedRunId} is not null)::int`,
    })
    .from(workingSetMember)
    .where(eq(workingSetMember.workingSetId, workingSetId))
    .groupBy(workingSetMember.status);
  const included = rows.find((r) => r.status === "included");
  return {
    included: included?.n ?? 0,
    setAside: rows.find((r) => r.status === "set_aside")?.n ?? 0,
    // Included members a completion answered for, kept or not — the set's
    // state, not what this call did.
    completed: included?.completed ?? 0,
  };
}
