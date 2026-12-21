/**
 * acquisition/runtime — the working set (decision 0100).
 *
 * A live find makes it: every person the find examined past the free
 * exclusions is a member, included. From there a person sets members aside,
 * each with a reason, by hand or by a closed predicate this domain
 * evaluates; completion (submit, then collect, in `complete.ts`) pays only for
 * the members still included and not yet answered for; and a seal makes a
 * list of the included members a completion recorded, none of them sealed
 * before. Several seals from one set make several lists.
 *
 * Nothing here spends, and nothing here reads an opt-out or protection: a
 * set is a selection in progress, and a list made from it is still a
 * selection, never a permission (0037). Completion reads both.
 */

import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { hostOf } from "@werunfoundry/core/identity";
import type { Identity } from "@werunfoundry/core/identity";
import type { ActorKind, Database, Trigger } from "@werunfoundry/core/runtime/run";
import { withRun } from "@werunfoundry/core/runtime/run";
import { person } from "@werunfoundry/relations/db/schema";
import { constituteList, readList } from "@werunfoundry/relations/runtime/list";

import { sourcingResult, workingSet, workingSetMember } from "../db/schema.js";
import type { Selection } from "./list.js";

/**
 * A refusal the caller can show as it is: nothing was written, or nothing
 * beyond the run that says so. Distinct from a fault, which a surface
 * answers as a failure.
 */
export class Refused extends Error {}

/**
 * The predicates this domain evaluates (0100). Closed: a caller names one of
 * these, never an expression. Both given, both must hold.
 */
export interface Predicate {
  /** The title the people source showed contains this, ignoring case. */
  titleContains?: string;
  /** The company's domain is this host, as protection reads one. */
  companyDomainIs?: string;
}

/** The predicate as given, checked: an unknown field, or an empty value, is refused. */
export function predicateOf(input: unknown): Predicate {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new Refused("a predicate is an object naming titleContains, companyDomainIs, or both");
  }
  const out: Predicate = {};
  for (const [field, value] of Object.entries(input)) {
    if (field !== "titleContains" && field !== "companyDomainIs") {
      throw new Refused(`${field} is not a predicate this domain evaluates; it evaluates titleContains and companyDomainIs`);
    }
    if (typeof value !== "string" || value.trim() === "") throw new Refused(`${field} is a non-empty string`);
    out[field] = value.trim();
  }
  if (out.titleContains === undefined && out.companyDomainIs === undefined) {
    throw new Refused("a predicate names titleContains, companyDomainIs, or both");
  }
  if (out.companyDomainIs !== undefined && hostOf(out.companyDomainIs) === "") {
    throw new Refused(`companyDomainIs is a domain: "${out.companyDomainIs}" is not one`);
  }
  return out;
}

/**
 * Why a member does not meet the predicate — the reason it is set aside
 * with — or nothing when it does. A title the people source never showed
 * does not contain anything: unknown is not a match.
 */
export function judge(p: Predicate, m: { title?: string | undefined; domain?: string | undefined }): string | undefined {
  const misses: string[] = [];
  if (p.titleContains !== undefined) {
    const title = m.title?.trim() ?? "";
    if (title === "") misses.push(`no title was shown, and the predicate asks for one containing "${p.titleContains}"`);
    else if (!title.toLowerCase().includes(p.titleContains.toLowerCase())) misses.push(`the title "${title}" does not contain "${p.titleContains}"`);
  }
  if (p.companyDomainIs !== undefined) {
    const want = hostOf(p.companyDomainIs);
    const host = hostOf(m.domain ?? "");
    if (host !== want) misses.push(host ? `the company's domain is ${host}, not ${want}` : `the company has no domain, and the predicate asks for ${want}`);
  }
  return misses.length > 0 ? `set aside by the predicate: ${misses.join("; ")}` : undefined;
}

/** A reason a reader can follow: it says something, in words. The schema refuses the rest too. */
function readable(reason: unknown): string {
  const r = typeof reason === "string" ? reason.trim() : "";
  if (!/\p{L}/u.test(r)) throw new Refused("a member is set aside with a reason, in words: it is what says leaving them out was meant (decision 0100)");
  return r;
}

export interface WorkingSetRead {
  id: string;
  key: string;
  description: string | null;
  findRunId: string;
  predicates: Predicate[] | null;
  actorId: string | null;
  createdAt: Date;
}

export async function readWorkingSet(db: Database, key: string): Promise<WorkingSetRead | undefined> {
  const [row] = await db
    .select({
      id: workingSet.id,
      key: workingSet.key,
      description: workingSet.description,
      findRunId: workingSet.findRunId,
      predicates: workingSet.predicates,
      actorId: workingSet.actorId,
      createdAt: workingSet.createdAt,
    })
    .from(workingSet)
    .where(eq(workingSet.key, key.trim()));
  return row;
}

async function mustRead(db: Database, key: string): Promise<WorkingSetRead> {
  const set = await readWorkingSet(db, key);
  if (!set) throw new Refused(`no working set ${key.trim()} is on record`);
  return set;
}

/** Drops a set and its members. Used when a find refuses under the host ceiling. */
export async function dropWorkingSet(db: Database, key: string): Promise<void> {
  await db.delete(workingSet).where(eq(workingSet.key, key.trim()));
}

/**
 * Members inserted together share one createdAt. The find's sourcing_result
 * order is the order people were examined — that is what a reader expects.
 */
const asFound = [asc(sourcingResult.createdAt), asc(sourcingResult.id)] as const;

/**
 * The set a live find makes of the people it found, with the predicate
 * given at the door applied as it would be after (0100): a member it does
 * not meet is set aside with its reason, and is in the set all the same.
 * A key written meanwhile keeps the first set, and the answer says so.
 */
export async function makeWorkingSet(
  db: Database,
  input: { key: string; description?: string; predicate?: Predicate; findRunId: string; actor: { type: ActorKind; id?: string } },
): Promise<{ id: string; included: number; setAside: number } | { conflict: string }> {
  return db.transaction(async (tx) => {
    const [made] = await tx
      .insert(workingSet)
      .values({
        key: input.key,
        ...(input.description ? { description: input.description } : {}),
        findRunId: input.findRunId,
        ...(input.predicate ? { predicates: [input.predicate] } : {}),
        actorType: input.actor.type,
        ...(input.actor.id ? { actorId: input.actor.id } : {}),
      })
      .onConflictDoNothing({ target: workingSet.key })
      .returning({ id: workingSet.id });
    if (!made) return { conflict: `a working set ${input.key} was made meanwhile; it stands, and this run's people are in no set` };
    const found = await tx
      .select({ id: sourcingResult.id, display: sourcingResult.display, company: sourcingResult.company })
      .from(sourcingResult)
      .where(and(eq(sourcingResult.runId, input.findRunId), eq(sourcingResult.outcome, "found")))
      .orderBy(asc(sourcingResult.createdAt), asc(sourcingResult.id));
    const members = found.map((f) => {
      const why = input.predicate ? judge(input.predicate, { title: f.display?.title, domain: (f.company as { domain?: string }).domain }) : undefined;
      return {
        workingSetId: made.id,
        sourcingResultId: f.id,
        status: why ? ("set_aside" as const) : ("included" as const),
        ...(why ? { reason: why } : {}),
        actorType: input.actor.type,
        ...(input.actor.id ? { actorId: input.actor.id } : {}),
        runId: input.findRunId,
      };
    });
    if (members.length > 0) await tx.insert(workingSetMember).values(members).onConflictDoNothing();
    const setAside = members.filter((m) => m.status === "set_aside").length;
    return { id: made.id, included: members.length - setAside, setAside };
  }) as Promise<{ id: string; included: number; setAside: number } | { conflict: string }>;
}

export interface WorkingSetSummary {
  key: string;
  description: string | null;
  findRunId: string;
  createdAt: Date;
  included: number;
  setAside: number;
  /** Included members a completion answered for, kept or not. */
  completed: number;
  /** Included members a completion recorded as a person. */
  recorded: number;
  /** Members a sealed list already names. */
  sealed: number;
}

/** The working sets, by key, at most 100, with what each holds. */
export async function listWorkingSets(db: Database): Promise<WorkingSetSummary[]> {
  const counted = (where: ReturnType<typeof sql>) => sql<number>`(count(${workingSetMember.id}) filter (where ${where}))::int`;
  return db
    .select({
      key: workingSet.key,
      description: workingSet.description,
      findRunId: workingSet.findRunId,
      createdAt: workingSet.createdAt,
      included: counted(sql`${workingSetMember.status} = 'included'`),
      setAside: counted(sql`${workingSetMember.status} = 'set_aside'`),
      completed: counted(sql`${workingSetMember.status} = 'included' and ${workingSetMember.completedRunId} is not null`),
      recorded: counted(sql`${workingSetMember.status} = 'included' and ${workingSetMember.personId} is not null`),
      sealed: counted(sql`${workingSetMember.sealedInListId} is not null`),
    })
    .from(workingSet)
    .leftJoin(workingSetMember, eq(workingSetMember.workingSetId, workingSet.id))
    .groupBy(workingSet.id)
    .orderBy(asc(workingSet.key))
    .limit(100);
}

export interface MemberRead {
  id: string;
  status: "included" | "set_aside";
  reason: string | null;
  fullName: string | null;
  title: string | null;
  companyDomain: string | null;
  companyName: string | null;
  completedRunId: string | null;
  personId: string | null;
  sealedInListId: string | null;
  /** What the completion that answered for this member concluded, and why. Null until one did. */
  completionOutcome: string | null;
  completionDetail: string | null;
}

/**
 * The members of a set, oldest first, at most 100: what the people source
 * showed and the company targeted, not their keys. A reader names a member
 * by its id to set it aside.
 */
export async function membersOf(db: Database, key: string): Promise<MemberRead[] | undefined> {
  const set = await readWorkingSet(db, key);
  if (!set) return undefined;
  // The find row is `found`; the reason a completion excluded someone lives
  // on the collect run, same subject, which `completedRunId` names.
  const completion = alias(sourcingResult, "completion");
  const rows = await db
    .select({
      id: workingSetMember.id,
      status: workingSetMember.status,
      reason: workingSetMember.reason,
      display: sourcingResult.display,
      company: sourcingResult.company,
      completedRunId: workingSetMember.completedRunId,
      personId: workingSetMember.personId,
      sealedInListId: workingSetMember.sealedInListId,
      completionOutcome: completion.outcome,
      completionDetail: completion.detail,
    })
    .from(workingSetMember)
    .innerJoin(sourcingResult, eq(sourcingResult.id, workingSetMember.sourcingResultId))
    .leftJoin(completion, and(eq(completion.runId, workingSetMember.completedRunId), eq(completion.subject, sourcingResult.subject)))
    .where(eq(workingSetMember.workingSetId, set.id))
    .orderBy(...asFound)
    .limit(100);
  return rows.map(({ display, company, ...m }) => {
    const c = company as { domain?: string; name?: string };
    return { ...m, fullName: display?.fullName ?? null, title: display?.title ?? null, companyDomain: c.domain ?? null, companyName: c.name ?? null };
  });
}

export interface ToComplete {
  memberId: string;
  /** The person's keys as found, or null once erased (0049). */
  person: Identity | null;
  display: { fullName?: string; title?: string } | null;
  company: unknown;
  subject: string;
}

/**
 * The members a completion pays for: included, and answered for by no
 * completion yet. What was set aside, or already completed — kept or
 * excluded — is never paid for again.
 */
export async function toComplete(db: Database, workingSetId: string): Promise<ToComplete[]> {
  const rows = await db
    .select({
      memberId: workingSetMember.id,
      person: sourcingResult.person,
      display: sourcingResult.display,
      company: sourcingResult.company,
      subject: sourcingResult.subject,
    })
    .from(workingSetMember)
    .innerJoin(sourcingResult, eq(sourcingResult.id, workingSetMember.sourcingResultId))
    .where(and(eq(workingSetMember.workingSetId, workingSetId), eq(workingSetMember.status, "included"), isNull(workingSetMember.completedRunId)))
    .orderBy(...asFound);
  return rows.map((r) => ({ ...r, person: (r.person as Identity | null) ?? null }));
}

/**
 * Sets members aside, each with the reason given (0100). A reason with no
 * word in it is refused before anything is written, and so is a member the
 * set does not hold, or one a sealed list already names: a sealed list does
 * not change, and taking someone out of a campaign is dropping their drafts.
 */
export async function setAside(
  db: Database,
  input: { key: string; memberIds: string[]; reason: unknown; by: string; trigger: Trigger },
): Promise<{ runId: string; setAside: number }> {
  const reason = readable(input.reason);
  const by = input.by.trim();
  if (by === "") throw new Refused("who sets aside is required: it is a person's decision");
  if (input.memberIds.length === 0) throw new Refused("name the members to set aside");
  const set = await mustRead(db, input.key);
  const ids = [...new Set(input.memberIds)];
  const held = await db
    .select({ id: workingSetMember.id, sealedInListId: workingSetMember.sealedInListId })
    .from(workingSetMember)
    .where(and(eq(workingSetMember.workingSetId, set.id), inArray(workingSetMember.id, ids)));
  const unknown = ids.filter((id) => !held.some((h) => h.id === id));
  if (unknown.length > 0) throw new Refused(`working set ${set.key} holds no member ${unknown.join(", ")}; nothing was set aside`);
  const sealed = held.filter((h) => h.sealedInListId !== null).map((h) => h.id);
  if (sealed.length > 0) throw new Refused(`a sealed list already names ${sealed.join(", ")}: a sealed list does not change; nothing was set aside`);
  return withRun(db, { processKey: "acquisition.working_set.set_aside", trigger: input.trigger, actor: { type: "human", id: by }, dryRun: false }, async (context) => {
    const written = await db
      .update(workingSetMember)
      .set({ status: "set_aside", reason, actorType: "human", actorId: by, runId: context.runId, updatedAt: new Date() })
      .where(and(eq(workingSetMember.workingSetId, set.id), inArray(workingSetMember.id, ids), isNull(workingSetMember.sealedInListId)))
      .returning({ id: workingSetMember.id });
    return { runId: context.runId, setAside: written.length };
  });
}

/**
 * Applies a closed predicate after the find, as it would have been at the
 * door: every included member it does not meet, and that no sealed list
 * names, is set aside with the predicate's reason. The predicate is kept
 * on the set, after those applied before it.
 */
export async function applyPredicate(
  db: Database,
  input: { key: string; predicate: unknown; by: string; trigger: Trigger },
): Promise<{ runId: string; setAside: number; included: number }> {
  const predicate = predicateOf(input.predicate);
  const by = input.by.trim();
  if (by === "") throw new Refused("who applies a predicate is required: it is a person's decision");
  const set = await mustRead(db, input.key);
  return withRun(db, { processKey: "acquisition.working_set.predicate", trigger: input.trigger, actor: { type: "human", id: by }, dryRun: false }, async (context) =>
    db.transaction(async (tx) => {
      const open = await tx
        .select({ id: workingSetMember.id, display: sourcingResult.display, company: sourcingResult.company })
        .from(workingSetMember)
        .innerJoin(sourcingResult, eq(sourcingResult.id, workingSetMember.sourcingResultId))
        .where(and(eq(workingSetMember.workingSetId, set.id), eq(workingSetMember.status, "included"), isNull(workingSetMember.sealedInListId)));
      let setAsideNow = 0;
      for (const m of open) {
        const why = judge(predicate, { title: m.display?.title, domain: (m.company as { domain?: string }).domain });
        if (!why) continue;
        await tx
          .update(workingSetMember)
          .set({ status: "set_aside", reason: why, actorType: "human", actorId: by, runId: context.runId, updatedAt: new Date() })
          .where(eq(workingSetMember.id, m.id));
        setAsideNow++;
      }
      await tx
        .update(workingSet)
        .set({ predicates: sql`coalesce(${workingSet.predicates}, '[]'::jsonb) || ${JSON.stringify([predicate])}::jsonb` })
        .where(eq(workingSet.id, set.id));
      return { runId: context.runId, setAside: setAsideNow, included: open.length - setAsideNow };
    }) as Promise<{ runId: string; setAside: number; included: number }>,
  );
}

/**
 * Why a seal found nobody. The query joins a recorded person, so an empty
 * result can mean any of the conditions it asked — name the first one that
 * failed, in the order the seal needs them (0100): included, answered by a
 * completion, recorded as a person, not yet sealed.
 */
async function whyNoneCanSeal(db: Database, set: { id: string; key: string }): Promise<string> {
  const rows = await db
    .select({
      status: workingSetMember.status,
      completedRunId: workingSetMember.completedRunId,
      personId: workingSetMember.personId,
      sealedInListId: workingSetMember.sealedInListId,
    })
    .from(workingSetMember)
    .where(eq(workingSetMember.workingSetId, set.id));
  const included = rows.filter((m) => m.status === "included");
  if (included.length === 0) return `no member of working set ${set.key} is included`;
  const completed = included.filter((m) => m.completedRunId);
  if (completed.length === 0) return `no included member of working set ${set.key} was answered for by a completion`;
  const recorded = completed.filter((m) => m.personId);
  if (recorded.length === 0) return `no included member of working set ${set.key} was recorded as a person`;
  return `every recorded member of working set ${set.key} is already sealed`;
}

/**
 * What a seal from the set would hold: the included members a completion
 * recorded, none named by a sealed list yet. The query kept beside the list
 * says where they came from (0037): the set's key, the predicates applied,
 * every member set aside with its reason, and the people included.
 */
export async function selectFromWorkingSet(db: Database, key: string): Promise<Selection & { memberIds: string[] }> {
  const set = await mustRead(db, key);
  const included = await db
    .select({ memberId: workingSetMember.id, personId: workingSetMember.personId, email: person.email })
    .from(workingSetMember)
    .innerJoin(person, eq(person.id, workingSetMember.personId))
    .innerJoin(sourcingResult, eq(sourcingResult.id, workingSetMember.sourcingResultId))
    .where(and(eq(workingSetMember.workingSetId, set.id), eq(workingSetMember.status, "included"), isNotNull(workingSetMember.personId), isNull(workingSetMember.sealedInListId)))
    .orderBy(...asFound);
  if (included.length === 0) throw new Refused(await whyNoneCanSeal(db, set));
  const setAsideRows = await db
    .select({ member: workingSetMember.id, reason: workingSetMember.reason })
    .from(workingSetMember)
    .innerJoin(sourcingResult, eq(sourcingResult.id, workingSetMember.sourcingResultId))
    .where(and(eq(workingSetMember.workingSetId, set.id), eq(workingSetMember.status, "set_aside")))
    .orderBy(...asFound);
  return {
    query: {
      from: "acquisition.working_set",
      key: set.key,
      predicates: set.predicates ?? [],
      setAside: setAsideRows,
      included: included.map((m) => m.personId!),
    },
    members: included.map((m) => ({ personId: m.personId!, reason: `included in working set ${set.key}` })),
    shown: included.map((m) => m.email ?? m.personId!),
    memberIds: included.map((m) => m.memberId),
  };
}

/**
 * Constitutes and seals a list from the set, in a person's run, and marks
 * the members it names as sealed — in one transaction: a seal made
 * meanwhile that took one of them leaves nothing written here. A key that
 * already names a list is refused before any run is opened.
 */
export async function constituteFromWorkingSet(
  db: Database,
  input: { key: string; listKey: string; description?: string; by: string; trigger: Trigger },
): Promise<{ runId: string; listId: string; members: number }> {
  const listKey = input.listKey.trim();
  const by = input.by.trim();
  if (listKey === "") throw new Refused("a list needs a key");
  if (by === "") throw new Refused("who constitutes it is required: this list is a person's selection");
  const existing = await readList(db, listKey);
  if (existing) throw new Refused(`a list ${listKey} already exists`);
  const selection = await selectFromWorkingSet(db, input.key);
  return withRun(db, { processKey: "acquisition.list.constitute", trigger: input.trigger, actor: { type: "human", id: by }, dryRun: false }, async (context) =>
    db.transaction(async (tx) => {
      const made = await constituteList(tx as unknown as Database, {
        key: listKey,
        ...(input.description ? { description: input.description } : {}),
        query: selection.query,
        members: selection.members,
        actor: { type: "human", id: by },
        runId: context.runId,
      });
      if (!made.constituted) throw new Refused(`a list ${listKey} was constituted meanwhile; nothing was sealed from the set`);
      const sealed = await tx
        .update(workingSetMember)
        .set({ sealedInListId: made.listId, actorType: "human", actorId: by, runId: context.runId, updatedAt: new Date() })
        .where(and(inArray(workingSetMember.id, selection.memberIds), isNull(workingSetMember.sealedInListId), eq(workingSetMember.status, "included")))
        .returning({ id: workingSetMember.id });
      if (sealed.length !== selection.memberIds.length) throw new Refused("a seal made meanwhile took some of these members, or one was set aside; nothing was sealed");
      return { runId: context.runId, listId: made.listId, members: made.members };
    }) as Promise<{ runId: string; listId: string; members: number }>,
  );
}
