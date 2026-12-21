/**
 * Tests for the sourcing path (decision 0031).
 *
 * The adapters are in memory, and that is a seam (CLAUDE.md §5). What this
 * file pins is the order of the passes and what each one spares or spends,
 * against a real database: every run is recorded, every outcome is written,
 * and the tests read both.
 *
 * Every exclusion test asserts on what was *paid for* and what was
 * *recorded*, not only on the report. A report can say "excluded" while the
 * completion was bought, or the person written anyway.
 */

import { strict as assert } from "node:assert";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";

import { drizzle } from "drizzle-orm/node-postgres";
import { Client } from "pg";

import type { CallResult, Contract } from "@werunfoundry/core/contracts/types";
import type { Identity } from "@werunfoundry/core/identity";
import { identityVocabulary } from "@werunfoundry/core/identity";
import { loadDomain } from "@werunfoundry/core/manifest/load";
import { fingerprinter, fingerprintOf, generateSecret } from "@werunfoundry/core/runtime/fingerprint";
import type { Registry } from "@werunfoundry/core/runtime/resolve";
import type { Database } from "@werunfoundry/core/runtime/run";
import { openRun } from "@werunfoundry/core/runtime/run";
import type { Crm } from "@werunfoundry/relations/contracts/crm";
import type { Completion, Enrichment } from "@werunfoundry/relations/contracts/enrichment";
import type { PeopleSource } from "@werunfoundry/relations/contracts/people-source";

import type { ProtectedAccount, TargetCompany, TargetList } from "../contracts/target-list.js";
import type { CompleteRequest, SourceRequest } from "./source.js";
import { abandonOrphanRun, adoptWorkingSetJob, collectWorkingSet, submitWorkingSet } from "./complete.js";
import { addressesElsewhere, companiesWanted, completeWorkingSet, source, sourcingRunSummary } from "./source.js";
import { applyPredicate, constituteFromWorkingSet, listWorkingSets, Refused, setAside } from "./working-set.js";

const base = process.env.TEST_DATABASE_URL;
const database = `kernel_source_${process.pid}`;
let admin: Client;
let client: Client;
let db: Database;

before(async () => {
  if (!base) return;
  admin = new Client({ connectionString: base });
  await admin.connect();
  await admin.query(`create database ${database}`);
  const url = new URL(base);
  url.pathname = `/${database}`;
  client = new Client({ connectionString: url.toString() });
  await client.connect();
  for (const layer of ["../../../core", "../../relations", ".."]) {
    const migrations = join(import.meta.dirname, layer, "db/migrations");
    for (const f of readdirSync(migrations).filter((x) => x.endsWith(".sql")).sort()) {
      await client.query(readFileSync(join(migrations, f), "utf8"));
    }
  }
  db = drizzle(client) as unknown as Database;
});

after(async () => {
  await client?.end();
  if (admin) {
    await admin.query(`drop database if exists ${database} with (force)`);
    await admin.end();
  }
});

/* -------------------------------------------------------------------------- */
/* An instance's world, in memory                                              */
/* -------------------------------------------------------------------------- */

const NOW = new Date("2026-06-01T12:00:00Z");
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000).toISOString();
const ok = <T>(value: T): CallResult<T> => ({ ok: true, value });
const down = (what: string): CallResult<never> => ({ ok: false, error: { code: "unavailable", message: `${what} is down`, retryable: true } });

interface Someone {
  id: string;
  handle: string;
  name: string;
  /** The title the people source shows; absent shows none. */
  title?: string;
  /** What completion finds for them; absent finds nothing. */
  email?: string;
  /** An address the people source itself returns, before completion. */
  known?: string;
}

const world = {
  candidates: [] as TargetCompany[],
  protected: [] as ProtectedAccount[],
  /** By company domain: the people the people source returns, with no address. */
  people: new Map<string, Someone[]>(),
  /** Domains and addresses the CRM knows. */
  crmCompanies: new Set<string>(),
  crmPeople: new Set<string>(),
  /** When set, the named read fails. */
  failing: new Set<string>(),
  /** How the next completion fails, if it does. */
  completionError: undefined as undefined | "unavailable" | "invalid",
  /** Handles whose completion the provider is down for, whatever `completionError` says. */
  downFor: new Set<string>(),
  searched: [] as string[],
  completed: [] as string[],
  /** When true, the find writes a ref and no handle (0104). */
  findWithoutHandle: false,
  resolved: [] as string[],
  resolveFail: new Set<string>(),
  /** Answers submit already holds, keyed by the id collect later reads (0101). */
  jobs: new Map<string, Completion>(),
  /** When set, a submit is accepted without returning a job id. */
  submitWithoutId: false,
  /** Handles whose job is still pending when collected. */
  pending: new Set<string>(),
  jobSeq: 0,
  /** When true, submit returns an id and no ready answer: collect reads. */
  async: false,
  crmCalls: 0,
  /** When set, the CRM answers for many domains at once, and records each batch asked. */
  crmBatched: false,
  crmBatches: [] as string[][],
  /** Domains the batched CRM leaves out of its answer — an adapter's bug, played. */
  crmUnanswered: new Set<string>(),
};

const targetList: TargetList = {
  provider: "memory-targets",
  async candidates() {
    return world.failing.has("candidates") ? down("candidates") : ok({ items: world.candidates, asOf: minutesAgo(10) });
  },
  async protectedAccounts() {
    return world.failing.has("protected") ? down("the protected set") : ok({ items: world.protected, asOf: minutesAgo(5) });
  },
  async freshness() {
    return world.failing.has("protected") ? down("the protected set") : ok({ asOf: minutesAgo(5) });
  },
} as unknown as TargetList;

const peopleSource: PeopleSource = {
  provider: "memory-people",
  searchPage: 10,
  searchCost: { amount: 1, unit: "credits" },
  get resolveCost() {
    return world.findWithoutHandle ? { amount: 1, unit: "credits" } : { amount: 0, unit: "credits" };
  },
  async peopleAt({ company }) {
    const domain = company.keys.find((k) => k.kind === "domain")?.value ?? "";
    world.searched.push(domain);
    const items = (world.people.get(domain) ?? []).map((p) => ({
      identity: {
        subject: "person" as const,
        keys: [
          { kind: "social_profile_id", network: "net_a", value: p.id },
          ...(world.findWithoutHandle
            ? [{ kind: "social_profile_ref", network: "net_a", value: `ref-${p.id}` }]
            : [{ kind: "social_profile_handle", network: "net_a", value: p.handle }]),
          ...(p.known ? [{ kind: "email", value: p.known }] : []),
        ],
      },
      display: { fullName: p.name, ...(p.title ? { title: p.title } : {}) },
    }));
    return ok({
      asOf: minutesAgo(60),
      items,
      cost: { amount: items.length, unit: "credits" },
    });
  },
  async resolveHandle({ identity }, ctx) {
    if (ctx.dryRun) return { ok: false, error: { code: "invalid", message: "a rehearsal does not resolve", retryable: false } };
    const ref = identity.keys.find((k) => k.kind === "social_profile_ref")?.value ?? "";
    world.resolved.push(ref);
    if (world.resolveFail.has(ref)) return { ok: false, error: { code: "not_found", message: "the identifier is unknown", retryable: false } };
    const someone = [...world.people.values()].flat().find((p) => `ref-${p.id}` === ref);
    if (!someone) return { ok: false, error: { code: "not_found", message: "the identifier is unknown", retryable: false } };
    return ok({ handle: someone.handle, cost: { amount: 1, unit: "credits" } });
  },
};

/** A paid source: one credit per address found, the way the real one counts. */
const enrichment: Enrichment = {
  provider: "memory-paid",
  finds: ["email"],
  async complete({ identity }, ctx): Promise<CallResult<Completion>> {
    const handle = identity.keys.find((k) => k.kind === "social_profile_handle")?.value ?? "";
    if (ctx.dryRun) return { ok: true, simulated: true, value: { found: false, asOf: NOW.toISOString() } };
    world.completed.push(handle);
    const failure = world.downFor.has(handle) ? "unavailable" : world.completionError;
    if (failure === "unavailable") return { ok: false, error: { code: "unavailable", message: "job job-42 (\"kernel run x\") was submitted and may have spent credits", retryable: false } };
    if (failure === "invalid") return { ok: false, error: { code: "invalid", message: "not a profile URL", retryable: false } };
    const someone = [...world.people.values()].flat().find((p) => p.handle === handle);
    if (!someone?.email) return ok({ found: false, asOf: NOW.toISOString(), cost: { amount: 0, unit: "credits" } });
    return ok({
      found: true,
      asOf: NOW.toISOString(),
      attested: { subject: "person", keys: [{ kind: "social_profile_id", network: "net_a", value: someone.id }, { kind: "email", value: someone.email }] },
      said: [{ key: { kind: "email", value: someone.email }, status: someone.email.startsWith("any") ? "CATCH_ALL" : "DELIVERABLE" }],
      cost: { amount: 1, unit: "credits" },
    });
  },
  async submit(request, ctx) {
    if (ctx.dryRun) return { ok: true, simulated: true, value: { jobId: "dry" } };
    const answered = await this.complete(request, ctx);
    if (!answered.ok) return answered;
    if (world.submitWithoutId) return { ok: true, value: { jobId: "" } };
    const handle = request.identity.keys.find((k) => k.kind === "social_profile_handle")?.value ?? "";
    const jobId = `job-${++world.jobSeq}-${handle}`;
    world.jobs.set(jobId, answered.value);
    // A synchronous source already holds the answer; an asynchronous one
    // leaves collect to read it. Tests of a pending job set `world.async`.
    return { ok: true, value: world.async ? { jobId } : { jobId, ready: answered.value } };
  },
  async read(jobId, request) {
    const handle = request.identity.keys.find((k) => k.kind === "social_profile_handle")?.value ?? "";
    if (world.pending.has(handle)) return { ok: true, value: { pending: true } };
    if (world.downFor.has(handle)) {
      return { ok: false, error: { code: "unavailable", message: `job ${jobId} could not be read`, retryable: false } };
    }
    const ready = world.jobs.get(jobId);
    if (!ready) return { ok: false, error: { code: "not_found", message: `no job ${jobId}`, retryable: false } };
    return { ok: true, value: ready };
  },
};

const crm = {
  provider: "memory-crm",
  async findCompanyByDomain(domain: string) {
    world.crmCalls++;
    if (world.failing.has("crm")) return down("the CRM");
    return ok(world.crmCompanies.has(domain) ? { ref: { externalId: `crm-${domain}` }, domain, fields: {} } : null);
  },
  async findPersonByEmail(email: string) {
    world.crmCalls++;
    if (world.failing.has("crm") || world.failing.has("crm-people")) return down("the CRM");
    return ok(world.crmPeople.has(email) ? { ref: { externalId: `crm-${email}` }, email, fields: {} } : null);
  },
} as unknown as Crm;

/** The same CRM, able to answer for many domains in one call — and never asked one at a time. */
const batchedCrm = {
  ...crm,
  async findCompanyByDomain() {
    throw new Error("asked one domain at a time, though it answers for many");
  },
  async findCompaniesByDomains(domains: readonly string[]) {
    world.crmBatches.push([...domains]);
    if (world.failing.has("crm")) return down("the CRM");
    return ok(
      new Map(
        domains
          .filter((d) => !world.crmUnanswered.has(d))
          .map((d) => [d, world.crmCompanies.has(d) ? { ref: { externalId: `crm-${d}` }, domain: d, fields: {} } : null]),
      ),
    );
  },
} as unknown as Crm;

const registry: Registry = {
  get: (c) => ({ target_list: targetList, people_source: peopleSource, crm: world.crmBatched ? batchedCrm : crm } as Record<string, Contract>)[c],
  require: () => {
    throw new Error("not used");
  },
  forChannel: () => undefined,
  all: () => [],
  sequence: <T extends Contract>(c: string) => (c === "enrichment" ? [{ adapter: enrichment as unknown as T, provider: "memory-paid", finds: ["email"], index: 0 }] : []),
  list: () => [],
};

const relationsDomain = loadDomain(join(import.meta.dirname, "../../relations/domain.yaml")).manifest;
if (!relationsDomain) throw new Error("relations/domain.yaml does not load");
const identity = identityVocabulary([relationsDomain], ["net_a"]);
/** The register's secret, under one version (0055). */
const SECRET = generateSecret();

const request = (over: Partial<SourceRequest> = {}): SourceRequest => ({
  maxPeople: 10,
  want: ["email"],
  protectedMaxAgeMinutes: 60,
  dryRun: false,
  trigger: "cli",
  actor: { type: "system", id: "test" },
  findCeiling: 10_000,
  ...over,
});
const run = (
  over: Partial<SourceRequest> = {},
  fingerprints = fingerprinter("T1", { T1: SECRET }, [], identity),
  deps: { summaryOf?: Parameters<typeof source>[0]["summaryOf"] } = {},
) => source({ db, registry, identity, fingerprints, now: () => NOW, ...deps }, request(over));

const recorded = async () => (await client.query("select email from relations.person order by email")).rows.map((r) => r.email as string);
const outcomes = async (runId: string) =>
  (await client.query("select pass, outcome, person_id is not null as has_person from acquisition.sourcing_result where run_id = $1 order by created_at, id", [runId])).rows as {
    pass: string;
    outcome: string;
    has_person: boolean;
  }[];
const runRow = async (id: string) =>
  (await client.query("select status, dry_run, error, summary from core.run where id = $1", [id])).rows[0] as {
    status: string;
    dry_run: boolean;
    error: string | null;
    summary: Record<string, unknown> | null;
  };
/** The register refuses a truncate that would destroy an entry (0052); between tests, its triggers are set aside, as only a database's owner can. */
const forgetRegister = () => client.query("set session_replication_role = replica; truncate relations.suppression; set session_replication_role = origin");
const kept = (r: Awaited<ReturnType<typeof run>>) => r.looked.filter((l) => l.outcome === "kept").map((l) => l.person?.keys.find((k) => k.kind === "email")?.value);

beforeEach(async () => {
  if (client) await client.query("truncate acquisition.working_set, acquisition.sourcing_result, relations.list, relations.person, relations.company, core.run cascade");
  world.candidates = [{ domain: "open.example.com", attributes: {} }];
  world.protected = [{ domain: "customer.example.org", reason: "customer" }];
  world.people = new Map([
    [
      "open.example.com",
      [
        { id: "101", handle: "ada", name: "Ada", email: "ada@open.example.com" },
        { id: "102", handle: "bo", name: "Bo", email: "bo@open.example.com" },
      ],
    ],
  ]);
  world.crmCompanies = new Set();
  world.crmPeople = new Set();
  world.failing = new Set();
  world.completionError = undefined;
  world.downFor = new Set();
  world.searched = [];
  world.completed = [];
  world.findWithoutHandle = false;
  world.resolved = [];
  world.resolveFail = new Set();
  world.jobs = new Map();
  world.submitWithoutId = false;
  world.pending = new Set();
  world.jobSeq = 0;
  world.async = false;
  world.crmCalls = 0;
  world.crmBatched = false;
  world.crmBatches = [];
  world.crmUnanswered = new Set();
});

/* -------------------------------------------------------------------------- */

describe("the sourcing path", { skip: base ? false : "TEST_DATABASE_URL is not set" }, () => {
  it("sources, completes and records the people it keeps, with what was said and what it cost", async () => {
    world.people.get("open.example.com")![1]!.email = "any@open.example.com";
    const r = await run();
    assert.equal(r.status, "succeeded", r.stoppedBy);
    assert.deepEqual(kept(r), ["ada@open.example.com", "any@open.example.com"]);
    assert.deepEqual(await recorded(), ["ada@open.example.com", "any@open.example.com"]);
    assert.deepEqual(r.spent, [
      { provider: "memory-people", amount: 2, unit: "credits" },
      { provider: "memory-paid", amount: 2, unit: "credits" },
    ]);
    assert.equal(r.findCost, 2);
    assert.deepEqual(r.looked[1]?.said?.map((s) => s.status), ["CATCH_ALL"]);
    assert.deepEqual(await outcomes(r.runId), [
      { pass: "person", outcome: "kept", has_person: true },
      { pass: "person", outcome: "kept", has_person: true },
    ]);
    assert.equal((await runRow(r.runId)).status, "succeeded");
  });
});

describe("the company pass, before anything is spent", { skip: base ? false : "TEST_DATABASE_URL is not set" }, () => {
  it("excludes a protected company and never looks up its people", async () => {
    world.candidates.push({ domain: "customer.example.org", attributes: {} });
    world.people.set("customer.example.org", [{ id: "201", handle: "cy", name: "Cy", email: "cy@elsewhere.example.net" }]);
    const r = await run();
    assert.deepEqual(world.searched, ["open.example.com"]);
    assert.ok(!world.completed.includes("cy"), "a protected company's person was paid for");
    assert.deepEqual(r.looked.filter((l) => l.pass === "company").map((l) => [l.outcome, l.company.domain]), [["protected", "customer.example.org"]]);
  });

  it("excludes a company the CRM knows and never looks up its people, saying what that spared", async () => {
    world.candidates.push({ domain: "client.example.net", attributes: {} });
    world.people.set("client.example.net", [{ id: "301", handle: "dee", name: "Dee", email: "dee@client.example.net" }]);
    world.crmCompanies.add("client.example.net");
    const r = await run({ peoplePerCompany: 3 });
    assert.deepEqual(world.searched, ["open.example.com"]);
    assert.ok(!world.completed.includes("dee"), "a CRM-known company's person was paid for");
    assert.ok(!(await recorded()).includes("dee@client.example.net"), "a CRM-known company's person was recorded");
    const excluded = r.looked.find((l) => l.company.domain === "client.example.net");
    assert.deepEqual([excluded?.pass, excluded?.outcome], ["company", "known_to_crm"]);
    assert.deepEqual(r.avoidedByCompanyPass, { companies: 1, peopleSearches: 1, completionsAtMost: 3 });
  });

  // The domain is open and unknown to the CRM: only the company id is protected.
  it("excludes a company protected by its company id alone, and never looks up its people", async () => {
    const id = { kind: "social_company_id", network: "net_a", value: "4242" };
    world.candidates = [{ domain: "open.example.com", identity: { subject: "company", keys: [{ kind: "domain", value: "open.example.com" }, id] }, attributes: {} }];
    world.protected = [{ domain: "client.example.net", identity: { subject: "company", keys: [{ kind: "domain", value: "client.example.net" }, id] }, reason: "customer" }];
    const r = await run();
    assert.deepEqual([world.searched, world.completed], [[], []]);
    assert.deepEqual(r.looked.map((l) => [l.pass, l.outcome]), [["company", "protected"]]);
    const kept = (await client.query("select company from acquisition.sourcing_result where run_id = $1", [r.runId])).rows[0]?.company;
    assert.deepEqual(kept?.identity?.keys, [{ kind: "domain", value: "open.example.com" }, id], "the company's keys were not kept with the outcome");
  });

  it("stops before anything is spent when the CRM cannot answer", async () => {
    world.failing.add("crm");
    const r = await run();
    assert.equal(r.status, "failed");
    assert.match(r.stoppedBy ?? "", /the CRM could not be read, so nothing was spent/);
    assert.deepEqual([world.searched, world.completed], [[], []]);
    assert.deepEqual(await recorded(), []);
    assert.equal((await runRow(r.runId)).status, "failed");
    // A stopped run still carries what was true when it stopped (0091).
    const summary = (await runRow(r.runId)).summary;
    assert.ok(summary, "a stopped run left summary null");
    assert.equal(summary.candidates, 1);
    assert.deepEqual(summary, sourcingRunSummary(r));
  });

  it("records a CRM refusal whole in the run, however long: the provider is quoted, not paraphrased", async () => {
    const verbatim = `rate limited — the provider's response, verbatim: status 429; headers: ${"x-padding: abc; ".repeat(60)}x-query-score: 145; body: {"code":"rate_limit_exceeded"}`;
    const real = crm.findCompanyByDomain.bind(crm);
    crm.findCompanyByDomain = async () => ({ ok: false, error: { code: "rate_limited", message: verbatim, retryable: true } });
    try {
      const r = await run();
      assert.equal(r.status, "failed");
      const recorded = (await runRow(r.runId)).error ?? "";
      assert.ok(recorded.length > 500, `the run kept ${recorded.length} characters`);
      assert.ok(recorded.endsWith(verbatim), "the run did not keep the provider's answer whole");
    } finally {
      crm.findCompanyByDomain = real;
    }
  });

  it("stops before asking the CRM or anyone when protection cannot be read", async () => {
    world.failing.add("protected");
    const r = await run();
    assert.equal(r.status, "failed");
    assert.match(r.stoppedBy ?? "", /protection unavailable/);
    assert.deepEqual([world.crmCalls, world.searched.length, world.completed.length], [0, 0, 0]);
  });

  it("checks every candidate against the CRM before the first search", async () => {
    world.candidates.push({ domain: "late.example.com", attributes: {} });
    // The CRM fails on the second company: the first company's people must not
    // have been searched or paid for yet.
    let calls = 0;
    const real = crm.findCompanyByDomain.bind(crm);
    crm.findCompanyByDomain = async (d, c) => (++calls === 2 ? down("the CRM") : real(d, c));
    try {
      const r = await run();
      assert.equal(r.status, "failed");
      assert.deepEqual([world.searched, world.completed], [[], []]);
    } finally {
      crm.findCompanyByDomain = real;
    }
  });
});

describe("the company pass, in one read of the CRM", { skip: base ? false : "TEST_DATABASE_URL is not set" }, () => {
  beforeEach(() => {
    world.crmBatched = true;
  });

  it("asks once about every distinct domain protection left, and excludes the known ones in the candidates' order", async () => {
    world.candidates.push(
      { domain: "customer.example.org", attributes: {} },
      { name: "No Domain", attributes: {} },
      { domain: "known.example.com", attributes: {} },
      { domain: "https://www.Known.example.com/about", attributes: {} },
    );
    world.crmCompanies.add("known.example.com");
    const r = await run();
    assert.equal(r.status, "succeeded", r.stoppedBy);
    assert.deepEqual(world.crmBatches, [["open.example.com", "known.example.com"]]);
    assert.equal(r.companyPass.skippedAsDuplicate, 1);
    assert.deepEqual(r.looked.filter((l) => l.pass === "company").map((l) => [l.outcome, l.company.domain ?? l.company.name]), [
      ["protected", "customer.example.org"],
      ["unreachable", "No Domain"],
      ["known_to_crm", "known.example.com"],
    ]);
    assert.deepEqual(world.searched, ["open.example.com"]);
  });

  it("stops before anything is spent when that read fails", async () => {
    world.failing.add("crm");
    const r = await run();
    assert.equal(r.status, "failed");
    assert.match(r.stoppedBy ?? "", /the CRM could not be read, so nothing was spent: unavailable: the CRM is down/);
    assert.deepEqual([world.searched, world.completed], [[], []]);
  });

  // open.example.com is neither protected nor known: only the guard on a
  // missing answer stands between it and a search.
  it("stops, concluding nothing, when the answer leaves a domain out: unanswered is not unknown", async () => {
    world.crmUnanswered.add("open.example.com");
    const r = await run();
    assert.equal(r.status, "failed");
    assert.match(r.stoppedBy ?? "", /gave no answer for open\.example\.com/);
    assert.deepEqual([world.searched, world.completed], [[], []]);
  });

  it("asks nothing when protection left no domain to ask about", async () => {
    world.candidates = [{ domain: "customer.example.org", attributes: {} }];
    const r = await run();
    assert.equal(r.status, "succeeded", r.stoppedBy);
    assert.deepEqual(world.crmBatches, []);
  });
});

describe("the person pass, on the completed identity", { skip: base ? false : "TEST_DATABASE_URL is not set" }, () => {
  // Bo has no address until completion gives one on a protected domain. The
  // company is open and the CRM knows nothing, so only protection asked
  // again, after completion, can stop Bo.
  it("replays protection after completion: an address it was given on a protected domain excludes the person", async () => {
    world.people.get("open.example.com")![1]!.email = "bo@customer.example.org";
    const r = await run();
    assert.deepEqual(kept(r), ["ada@open.example.com"]);
    assert.ok(!(await recorded()).includes("bo@customer.example.org"), "a protected person was recorded");
    const bo = r.looked.find((l) => l.person?.keys.some((k) => k.value === "bo@customer.example.org"));
    assert.deepEqual([bo?.pass, bo?.outcome], ["person", "protected"]);
    assert.deepEqual(r.spentOnExcludedPeople, [{ provider: "memory-paid", amount: 1, unit: "credits" }]);
  });

  it("excludes a person the CRM knows by the address completion found", async () => {
    world.crmPeople.add("bo@open.example.com");
    const r = await run();
    assert.deepEqual(kept(r), ["ada@open.example.com"]);
    assert.ok(!(await recorded()).includes("bo@open.example.com"), "a CRM-known person was recorded");
    assert.equal(r.looked.find((l) => l.outcome === "known_to_crm")?.pass, "person");
  });

  it("stops when the CRM cannot answer for a person, recording nobody further", async () => {
    world.failing.add("crm-people");
    const r = await run();
    assert.equal(r.status, "failed");
    assert.match(r.stoppedBy ?? "", /the CRM could not be read/);
    assert.deepEqual(await recorded(), []);
    assert.equal(world.completed.length, 1, "the run went on paying after the CRM went quiet");
  });

  it("excludes a person the register holds an objection for, though nobody is on record (0055)", async () => {
    await client.query("insert into relations.suppression (fingerprint, chain, written_at) values ($1, '{T1}', now())", [fingerprintOf(SECRET, { kind: "email", value: "bo@open.example.com" }, identity)]);
    try {
      const r = await run();
      assert.deepEqual(kept(r), ["ada@open.example.com"]);
      assert.deepEqual(r.looked.filter((l) => l.outcome === "opted_out").map((l) => l.detail), ["objected before an erasure; the register holds it"]);
    } finally {
      await forgetRegister();
    }
  });

  it("stops the run while the register cannot be read: a version's secret is missing (0063)", async () => {
    const r = await run({}, fingerprinter("T1", { T1: SECRET }, ["T0"], identity));
    assert.match(r.stoppedBy ?? "", /the objection cannot be read: the register cannot be read: no secret is held for version T0/);
    assert.deepEqual(kept(r), []);
  });

  it("excludes a person who opted out", async () => {
    await client.query("insert into relations.person (email, external_id, opted_out_at) values ('bo@open.example.com', 'net_a:102', now())");
    const r = await run();
    assert.deepEqual(kept(r), ["ada@open.example.com"]);
    assert.equal(r.looked.find((l) => l.outcome === "opted_out")?.pass, "person");
  });

  it("excludes a person completion found no address for, as incomplete, recording nobody", async () => {
    delete world.people.get("open.example.com")![1]!.email;
    const r = await run();
    assert.deepEqual(kept(r), ["ada@open.example.com"]);
    assert.equal(r.looked.find((l) => l.outcome === "incomplete")?.person?.keys.find((k) => k.kind === "social_profile_handle")?.value, "bo");
    assert.deepEqual(await recorded(), ["ada@open.example.com"]);
  });
});

describe("what is paid for", { skip: base ? false : "TEST_DATABASE_URL is not set" }, () => {
  it("completes no more than maxPeople, and says who was not reached", async () => {
    world.people.get("open.example.com")!.push({ id: "103", handle: "cy", name: "Cy", email: "cy@open.example.com" });
    const r = await run({ maxPeople: 2 });
    assert.equal(world.completed.length, 2);
    assert.equal(r.looked.filter((l) => l.outcome === "not_reached").length, 1);
  });

  it("refuses a run without a ceiling", async () => {
    await assert.rejects(run({ maxPeople: 0 }), /maxPeople must be a positive whole number/);
  });

  it("stops at a provider-level failure, naming the job, and pays for nobody after it", async () => {
    world.completionError = "unavailable";
    const r = await run();
    assert.equal(r.status, "failed");
    assert.match(r.stoppedBy ?? "", /job-42/);
    assert.equal(world.completed.length, 1, "another person was paid for after the provider failed");
    const row = (await client.query("select detail from acquisition.sourcing_result where run_id = $1 and outcome = 'unreachable'", [r.runId])).rows[0];
    assert.match(row?.detail ?? "", /job-42/, "the job's id was not kept with the run");
  });

  it("goes on after a failure that is the person's, not the provider's", async () => {
    world.completionError = "invalid";
    const r = await run();
    assert.equal(r.status, "succeeded");
    assert.equal(world.completed.length, 2);
  });

  it("counts as sent to a source only the people a source was asked about", async () => {
    const r = await run({ want: ["social_profile_id"] });
    assert.deepEqual([r.peopleTaken, r.completions], [2, 0]);
    // A fresh cursor: otherwise the second run skips what the first examined (0043).
    await client.query("truncate acquisition.sourcing_result cascade");
    const paid = await run();
    assert.deepEqual([paid.peopleTaken, paid.completions], [2, 2]);
  });

  it("does not pay twice for a person met twice in the run", async () => {
    world.candidates.push({ domain: "twin.example.com", attributes: {} });
    world.people.set("twin.example.com", [{ id: "101", handle: "ada", name: "Ada", email: "ada@open.example.com" }]);
    const r = await run();
    assert.deepEqual(world.completed, ["ada", "bo"]);
    assert.equal(r.avoidedBeforeCompletion, 1);
  });
});

describe("before paying", { skip: base ? false : "TEST_DATABASE_URL is not set" }, () => {
  it("does not pay for a person whose address, given by the people source, is already protected", async () => {
    world.people.get("open.example.com")!.push({ id: "104", handle: "eve", name: "Eve", known: "eve@customer.example.org", email: "eve@customer.example.org" });
    const r = await run();
    assert.ok(!world.completed.includes("eve"), "a person already known to be protected was paid for");
    const eve = r.looked.find((l) => l.person?.keys.some((k) => k.value === "eve@customer.example.org"));
    assert.deepEqual([eve?.outcome, eve?.detail], ["protected", "an address it already had is on a protected domain; not completed"]);
    assert.equal(r.avoidedBeforeCompletion, 1);
  });

  it("excludes a person left with no address: neither protection nor the CRM can conclude about them", async () => {
    // Asking for a key the person already has: nothing is completed, and no
    // address ever arrives.
    const r = await run({ want: ["social_profile_id"] });
    assert.deepEqual(world.completed, []);
    assert.deepEqual(r.looked.map((l) => l.outcome), ["unreachable", "unreachable"]);
    assert.match(r.looked[0]?.detail ?? "", /no address: neither protection nor the CRM/);
    assert.deepEqual(await recorded(), []);
  });
});

describe("a dry run", { skip: base ? false : "TEST_DATABASE_URL is not set" }, () => {
  it("takes the declared page when peoplePerCompany is omitted (0103)", async () => {
    const r = await run({ dryRun: true });
    assert.equal(r.companyPass.wanted, companiesWanted(10, 10));
  });

  it("records nobody, calls no people source, and announces the bill (0103)", async () => {
    const r = await run({ dryRun: true });
    assert.equal(r.status, "succeeded", r.stoppedBy);
    assert.deepEqual([world.searched, world.completed, await recorded()], [[], [], []]);
    assert.deepEqual(r.spent, []);
    assert.deepEqual(r.rehearsal, {
      companies: ["open.example.com"],
      billedResults: 10,
      cost: { amount: 10, unit: "credits" },
    });
    assert.equal((await outcomes(r.runId)).filter((o) => o.pass === "person").length, 0);
    assert.equal((await runRow(r.runId)).dry_run, true);
  });

  it("writes a non-null summary of the funnel counts (0091)", async () => {
    const r = await run({ dryRun: true });
    const row = await runRow(r.runId);
    assert.ok(row.summary, "a dry run left summary null");
    assert.deepEqual(row.summary, sourcingRunSummary(r));
    assert.equal(row.summary.candidates, 1);
    assert.equal(row.summary.kept, 0);
    assert.equal((row.summary.companyPass as { examined: number }).examined, 1);
    assert.equal(row.summary.peopleSearches, 0);
    assert.equal(row.summary.peopleTaken, 0);
    assert.equal(row.summary.completions, 0);
    assert.equal(row.summary.billedResults, 10);
    assert.equal(row.summary.rehearsalCost, 10);
  });

  it("leaves summary null when Finish is not passed one — the call is what writes it", async () => {
    // Contre-témoin: remove only summaryOf's return; the same dry run then
    // closes with a null column, so the non-null above was this argument.
    const r = await run({ dryRun: true }, fingerprinter("T1", { T1: SECRET }, [], identity), {
      summaryOf: () => undefined,
    });
    assert.equal(r.status, "succeeded", r.stoppedBy);
    assert.equal((await runRow(r.runId)).summary, null);
  });
});

describe("the company pass asks only what the run needs (decision 0043)", { skip: base ? false : "TEST_DATABASE_URL is not set" }, () => {
  const open = (n: number, from = 0) => Array.from({ length: n }, (_, i) => ({ domain: `c${from + i}.example.com`, attributes: {} }));
  const asked = () => world.crmBatches.flat();

  beforeEach(() => {
    world.crmBatched = true;
    world.crmBatches = [];
    world.crmUnanswered = new Set();
    world.people = new Map();
  });

  it("wants what the ceiling needs, plus a quarter again, at least one", () => {
    assert.deepEqual([companiesWanted(10, 1), companiesWanted(2, 1), companiesWanted(10, 5), companiesWanted(1, 5)], [13, 3, 3, 2]);
  });

  it("stops after the batch in which enough companies survived", async () => {
    world.candidates = open(60);
    const r = await run({ maxPeople: 2, peoplePerCompany: 1 });
    assert.deepEqual(r.companyPass, { wanted: 3, survived: 20, examined: 20, skippedAsExamined: 0, skippedAsDuplicate: 0, exhausted: false });
    assert.equal(asked().length, 20);
  });

  it("reads another batch while too few have survived", async () => {
    world.candidates = open(60);
    for (const c of open(20)) world.crmCompanies.add(c.domain);
    const r = await run({ maxPeople: 2, peoplePerCompany: 1 });
    assert.deepEqual([r.companyPass.examined, r.companyPass.survived, world.crmBatches.length], [40, 20, 2]);
  });

  it("stops when the candidates run out first, says so, and goes on with what survived", async () => {
    world.candidates = open(5);
    for (const c of open(4)) world.crmCompanies.add(c.domain);
    const r = await run({ maxPeople: 2, peoplePerCompany: 1 });
    assert.deepEqual(r.companyPass, { wanted: 3, survived: 1, examined: 5, skippedAsExamined: 0, skippedAsDuplicate: 0, exhausted: true });
    assert.deepEqual(world.searched, ["c4.example.com"]);
    assert.equal(r.status, "succeeded");
  });

  /** One person at each company, so that what is searched leaves rows. */
  const staffed = (n: number) => {
    world.candidates = open(n);
    world.people = new Map(open(n).map((c, i) => [c.domain, [{ id: `${200 + i}`, handle: `p${i}`, name: `P${i}`, email: `p${i}@${c.domain}` }]]));
  };

  it("does not ask again about what a previous live run examined", async () => {
    staffed(60);
    await run({ maxPeople: 2, peoplePerCompany: 1 });
    world.crmBatches = [];
    const second = await run({ maxPeople: 2, peoplePerCompany: 1 });
    assert.ok(!asked().some((d) => ["c0.example.com", "c1.example.com"].includes(d)), `asked again: ${asked().slice(0, 3).join(", ")}`);
    assert.equal(second.companyPass.skippedAsExamined, 2);
  });

  it("counts a company the ceiling stopped before as not yet examined", async () => {
    staffed(60);
    const first = await run({ maxPeople: 2, peoplePerCompany: 1 });
    // Two companies were searched; the other eighteen that survived were not reached.
    assert.equal(first.looked.filter((l) => l.outcome === "not_reached").length, 18);
    world.crmBatches = [];
    await run({ maxPeople: 2, peoplePerCompany: 1 });
    assert.ok(asked().includes("c2.example.com"), "a company not reached was skipped as examined");
  });

  it("counts a company searched and found empty as examined", async () => {
    world.candidates = open(60);
    const first = await run({ maxPeople: 2, peoplePerCompany: 1 });
    assert.equal(first.looked.filter((l) => l.pass === "company" && l.outcome === "kept").length, 20);
    world.crmBatches = [];
    const second = await run({ maxPeople: 2, peoplePerCompany: 1 });
    assert.equal(second.companyPass.skippedAsExamined, 20);
    assert.ok(!asked().includes("c0.example.com"));
  });

  it("does not let a dry run advance the cursor", async () => {
    world.candidates = open(60);
    await run({ maxPeople: 2, peoplePerCompany: 1, dryRun: true });
    world.crmBatches = [];
    const live = await run({ maxPeople: 2, peoplePerCompany: 1 });
    assert.equal(live.companyPass.skippedAsExamined, 0);
    assert.ok(asked().includes("c0.example.com"));
  });

  it("leaves no company row when the CRM fails in a later batch, not even the earlier batches'", async () => {
    world.candidates = [...open(20), ...open(20, 20)];
    for (const c of open(20)) world.crmCompanies.add(c.domain);
    world.crmUnanswered = new Set(["c25.example.com"]);
    const r = await run({ maxPeople: 2, peoplePerCompany: 1 });
    assert.match(r.stoppedBy ?? "", /gave no answer for c25\.example\.com/);
    assert.deepEqual(world.crmBatches.length, 2);
    assert.deepEqual(await outcomes(r.runId), []);
  });

  it("takes one host once, even when two rows spell it differently", async () => {
    // Fixture isolates the host skip: both rows would survive protection and
    // the CRM, and a raw-string compare would keep both.
    world.candidates = [
      { domain: "open.example.com", attributes: {} },
      { domain: "http://WWW.Open.example.com/about", attributes: {} },
      { domain: "other.example.com", attributes: {} },
    ];
    world.people = new Map([
      ["open.example.com", [{ id: "401", handle: "ada", name: "Ada", email: "ada@open.example.com" }]],
      ["other.example.com", [{ id: "402", handle: "bo", name: "Bo", email: "bo@other.example.com" }]],
    ]);
    const r = await run({ maxPeople: 10, peoplePerCompany: 1 });
    assert.equal(r.status, "succeeded", r.stoppedBy);
    assert.deepEqual(r.companyPass, { wanted: 13, survived: 2, examined: 2, skippedAsExamined: 0, skippedAsDuplicate: 1, exhausted: true });
    assert.deepEqual(world.searched, ["open.example.com", "other.example.com"]);
    assert.equal(r.peopleSearches, 2);
  });

  it("prices a rehearsal from the hosts kept, not from the duplicate rows", async () => {
    world.candidates = [
      { domain: "open.example.com", attributes: {} },
      { domain: "http://WWW.Open.example.com/about", attributes: {} },
    ];
    const r = await run({ dryRun: true });
    assert.equal(r.status, "succeeded", r.stoppedBy);
    assert.deepEqual(world.searched, []);
    assert.equal(r.companyPass.skippedAsDuplicate, 1);
    assert.deepEqual(r.rehearsal, {
      companies: ["open.example.com"],
      billedResults: 10,
      cost: { amount: 10, unit: "credits" },
    });
  });
});

describe("protection by ancestry, through the company pass (decision 0044)", { skip: base ? false : "TEST_DATABASE_URL is not set" }, () => {
  it("excludes a protected subdomain and an unreadable domain, each for its reason, and counts the hits", async () => {
    world.candidates = [
      { domain: "app.customer.example.org", attributes: {} },
      { domain: "bad domain.example.com", attributes: {} },
      { domain: "open.example.com", attributes: {} },
    ];
    const r = await run();
    const company = (d: string) => r.looked.find((l) => l.pass === "company" && l.company.domain === d);
    assert.deepEqual([company("app.customer.example.org")?.outcome, company("bad domain.example.com")?.outcome], ["protected", "unreadable_key"]);
    assert.deepEqual(r.protectionHits, [{ entry: "customer.example.org", candidates: 1 }]);
    assert.deepEqual(
      (await outcomes(r.runId)).filter((o) => o.pass === "company").map((o) => o.outcome).sort(),
      ["protected", "unreadable_key"],
    );
  });
});

describe("the person pass walks the ancestors of an address (decision 0044)", { skip: base ? false : "TEST_DATABASE_URL is not set" }, () => {
  it("excludes, after completion, a person whose address is on a subdomain of a protected domain", async () => {
    // The company is open; only the completed address, one level under a protected domain, can protect her.
    world.people.get("open.example.com")!.push({ id: "105", handle: "zoe", name: "Zoe", email: "zoe@mail.customer.example.org" });
    const r = await run();
    const zoe = r.looked.find((l) => l.person?.keys.some((k) => k.value === "zoe@mail.customer.example.org"));
    assert.deepEqual([zoe?.pass, zoe?.outcome, zoe?.detail], ["person", "protected", "an address completion gave it is on a protected domain"]);
    assert.ok(!kept(r).includes("zoe@mail.customer.example.org"), "a person on a protected subdomain was kept");
  });
});

describe("a kept person is at the company that was targeted (decision 0045)", { skip: base ? false : "TEST_DATABASE_URL is not set" }, () => {
  const looked = (r: Awaited<ReturnType<typeof run>>, address: string) => r.looked.find((l) => l.person?.keys.some((k) => k.value === address));

  it("excludes, after completion, a person whose address is at another company — and asks the CRM nothing about them", async () => {
    // Listed at the targeted company by the people source; completion says they work elsewhere now.
    world.people.set("open.example.com", [{ id: "401", handle: "ivy", name: "Ivy", email: "ivy@elsewhere.example.net" }]);
    const r = await run();
    const ivy = looked(r, "ivy@elsewhere.example.net");
    assert.deepEqual([ivy?.pass, ivy?.outcome, ivy?.detail], ["person", "off_target", "its address is at elsewhere.example.net, not at open.example.com, the company targeted"]);
    // One lookup: the company's, in the company pass. None for the person.
    assert.equal(world.crmCalls, 1, "the CRM was asked about a person already excluded");
    assert.deepEqual(kept(r), []);
    assert.deepEqual(await recorded(), [], "a person off target was recorded");
  });

  it("keeps a person whose address is under the targeted company's domain", async () => {
    world.people.set("open.example.com", [{ id: "402", handle: "jo", name: "Jo", email: "jo@eu.open.example.com" }]);
    const r = await run();
    assert.deepEqual(kept(r), ["jo@eu.open.example.com"]);
  });

  it("needs every address at the targeted company, not one of them", () => {
    assert.deepEqual(addressesElsewhere(["kit@open.example.com", "kit@elsewhere.example.net"], "open.example.com"), ["elsewhere.example.net"]);
    assert.deepEqual(addressesElsewhere(["kit@open.example.com", "kit@eu.open.example.com"], "open.example.com"), []);
  });

  it("calls an address with no readable domain elsewhere: it cannot be shown to be at the company", () => {
    assert.deepEqual(addressesElsewhere(["kit@not a host"], "open.example.com"), ["not a host"]);
  });

  it("says protected first when an address is both protected and elsewhere", async () => {
    world.people.set("open.example.com", [{ id: "404", handle: "lu", name: "Lu", email: "lu@customer.example.org" }]);
    const r = await run();
    assert.equal(looked(r, "lu@customer.example.org")?.outcome, "protected");
  });

  it("does not file the person under the company their address names", async () => {
    world.people.set("open.example.com", [{ id: "405", handle: "mo", name: "Mo", email: "mo@elsewhere.example.net" }]);
    await run();
    assert.deepEqual((await client.query("select domain from relations.company")).rows, []);
  });
});

/* -------------------------------------------------------------------------- */
/* The working set (decision 0100)                                             */
/* -------------------------------------------------------------------------- */

describe("the working set: find, then complete (decision 0100)", { skip: base ? false : "TEST_DATABASE_URL is not set" }, () => {
  const deps = () => ({ db, registry, identity, fingerprints: fingerprinter("T1", { T1: SECRET }, [], identity), now: () => NOW });
  const req = (over: Partial<CompleteRequest> = {}): CompleteRequest => ({
    key: "q3",
    maxPeople: 10,
    want: ["email"],
    protectedMaxAgeMinutes: 60,
    dryRun: false,
    trigger: "cli",
    actor: { type: "human", id: "an operator" },
    ...over,
  });
  const complete = async (over: Partial<CompleteRequest> = {}) => {
    const r = req(over);
    const submitted = await submitWorkingSet(deps(), r);
    if (r.dryRun) return submitted;
    const waiting = Number((await client.query("select count(*) from acquisition.working_set_job where job_id is not null and collected_run_id is null")).rows[0].count);
    return waiting > 0 ? collectWorkingSet(deps(), r) : submitted;
  };
  const members = async (key = "q3") =>
    (
      await client.query(
        `select m.id, m.status, m.reason, m.person_id, m.completed_run_id, m.sealed_in_list_id, r.display->>'fullName' as name, r.display->>'title' as title
           from acquisition.working_set_member m
           join acquisition.working_set s on s.id = m.working_set_id
           join acquisition.sourcing_result r on r.id = m.sourcing_result_id
          where s.key = $1 order by r.created_at, r.id`,
        [key],
      )
    ).rows as { id: string; status: string; reason: string | null; person_id: string | null; completed_run_id: string | null; sealed_in_list_id: string | null; name: string; title: string | null }[];
  const runsOf = async (processKey: string) => Number((await client.query("select count(*) from core.run where process_key = $1", [processKey])).rows[0].count);

  beforeEach(() => {
    world.people = new Map([
      [
        "open.example.com",
        [
          { id: "101", handle: "ada", name: "Ada", title: "Head of Sales", email: "ada@open.example.com" },
          { id: "102", handle: "bo", name: "Bo", title: "Engineer", email: "bo@open.example.com" },
        ],
      ],
    ]);
  });

  it("writes everyone past the free exclusions as found, pays for the search, and makes the set of them, included", async () => {
    world.people.get("open.example.com")!.push({ id: "104", handle: "eve", name: "Eve", known: "eve@customer.example.org", email: "eve@customer.example.org" });
    const r = await run({ find: { key: "q3", description: "a first look" } });
    assert.equal(r.status, "succeeded", r.stoppedBy);
    assert.deepEqual(world.completed, [], "a find paid for a completion");
    assert.equal(r.completions, 0);
    assert.deepEqual(await recorded(), [], "a find recorded a person");
    assert.deepEqual(await outcomes(r.runId), [
      { pass: "person", outcome: "found", has_person: false },
      { pass: "person", outcome: "found", has_person: false },
      { pass: "person", outcome: "protected", has_person: false },
    ]);
    assert.deepEqual(r.workingSet, { key: "q3", included: 2, setAside: 0 });
    assert.deepEqual(
      (await members()).map((m) => [m.name, m.title, m.status, m.person_id, m.completed_run_id]),
      [
        ["Ada", "Head of Sales", "included", null, null],
        ["Bo", "Engineer", "included", null, null],
      ],
    );
    assert.equal((await runRow(r.runId)).summary?.found, 2);
    assert.equal(r.findCost, 3);
    assert.equal((await runRow(r.runId)).summary?.findCost, 3);
  });

  it("refuses a live find when the instance names no findCeiling, before a run is opened (0103)", async () => {
    const before = await runsOf("acquisition.source");
    await assert.rejects(run({ find: { key: "q3" }, findCeiling: undefined }), (e: Error) => e instanceof Refused && /names no findCeiling/.test(e.message));
    assert.equal(await runsOf("acquisition.source"), before);
    assert.deepEqual(world.searched, []);
  });

  it("refuses peoplePerCompany above the declared page, before a run is opened (0103)", async () => {
    const before = await runsOf("acquisition.source");
    await assert.rejects(
      run({ find: { key: "q3" }, peoplePerCompany: 25 }),
      (e: Error) => e instanceof Refused && /peoplePerCompany is 25, more than the page of 10/.test(e.message),
    );
    assert.equal(await runsOf("acquisition.source"), before);
    assert.deepEqual(world.searched, []);
  });

  it("refuses a live find whose asked bill exceeds findCeiling, naming both numbers, and searches nobody (0103)", async () => {
    // maxPeople 10 at 5 per company wants 3 companies; the declared page is 10; 30 billed results.
    await assert.rejects(
      run({ find: { key: "q3" }, findCeiling: 20, peoplePerCompany: 5 }),
      (e: Error) => e instanceof Refused && /30 billed results planned/.test(e.message) && /ceiling of 20/.test(e.message),
    );
    assert.deepEqual(world.searched, []);
  });

  it("advances the cursor: what a live find examined, a later run does not ask about again", async () => {
    await run({ find: { key: "q3" } });
    world.searched = [];
    const again = await run();
    assert.equal(again.companyPass.skippedAsExamined, 1);
    assert.deepEqual(world.searched, []);
  });

  it("makes no set on a dry find, and its rows count for no cursor", async () => {
    const r = await run({ find: { key: "q3" }, dryRun: true });
    assert.deepEqual(world.searched, []);
    assert.deepEqual((await outcomes(r.runId)).filter((o) => o.pass === "person"), []);
    assert.equal(r.workingSet, undefined);
    assert.equal(r.rehearsal?.billedResults, 10);
    assert.deepEqual((await client.query("select key from acquisition.working_set")).rows, []);
    world.searched = [];
    await run();
    assert.deepEqual(world.searched, ["open.example.com"], "a dry find advanced the cursor");
  });

  it("leaves the company pass as it is: a protected company is excluded before its people are looked up", async () => {
    world.candidates.push({ domain: "customer.example.org", attributes: {} });
    world.people.set("customer.example.org", [{ id: "201", handle: "cy", name: "Cy", email: "cy@customer.example.org" }]);
    const r = await run({ find: { key: "q3" } });
    assert.ok(!world.searched.includes("customer.example.org"));
    assert.equal(r.looked.find((l) => l.company.domain === "customer.example.org")?.outcome, "protected");
    assert.equal(r.workingSet?.included, 2);
  });

  it("refuses a key already taken, live or dry, before a run is opened", async () => {
    await run({ find: { key: "q3" } });
    const before = await runsOf("acquisition.source");
    for (const dryRun of [false, true]) {
      await assert.rejects(run({ find: { key: " q3 " }, dryRun }), (e: Error) => e instanceof Refused && /a working set q3 already exists/.test(e.message));
    }
    assert.equal(await runsOf("acquisition.source"), before);
  });

  it("refuses a live find when included exceeds the host ceiling, names both numbers, and keeps no set", async () => {
    await assert.rejects(
      run({ find: { key: "q3" }, completeCeiling: 1 }),
      (e: Error) => e instanceof Refused && /2 members of working set q3 would be included.*host ceiling of 1 completions; the set was not kept/.test(e.message),
    );
    assert.deepEqual((await client.query("select key from acquisition.working_set")).rows, []);
  });

  it("applies a predicate given at the door: who does not meet it is in the set, set aside, with why", async () => {
    const r = await run({ find: { key: "q3", predicate: { titleContains: "sales" } } });
    assert.deepEqual(r.workingSet, { key: "q3", included: 1, setAside: 1 });
    assert.deepEqual(
      (await members()).map((m) => [m.name, m.status, m.reason]),
      [
        ["Ada", "included", null],
        ["Bo", "set_aside", 'set aside by the predicate: the title "Engineer" does not contain "sales"'],
      ],
    );
    assert.deepEqual((await client.query("select predicates from acquisition.working_set")).rows[0].predicates, [{ titleContains: "sales" }]);
  });

  it("refuses a predicate it does not evaluate, before a run is opened", async () => {
    await assert.rejects(run({ find: { key: "q3", predicate: { titleMatches: ".*" } as never } }), (e: Error) => e instanceof Refused && /titleMatches is not a predicate this domain evaluates/.test(e.message));
    assert.equal(await runsOf("acquisition.source"), 0);
  });

  it("applies a predicate after the find, as at the door, and keeps it on the set after the others", async () => {
    await run({ find: { key: "q3", predicate: { companyDomainIs: "open.example.com" } } });
    const r = await applyPredicate(db, { key: "q3", predicate: { titleContains: "head" }, by: "an operator", trigger: "cli" });
    assert.deepEqual([r.setAside, r.included], [1, 1]);
    assert.deepEqual((await members()).map((m) => m.status), ["included", "set_aside"]);
    assert.deepEqual((await client.query("select predicates from acquisition.working_set")).rows[0].predicates, [{ companyDomainIs: "open.example.com" }, { titleContains: "head" }]);
    assert.deepEqual((await client.query("select actor_type, actor_id from core.run where process_key = 'acquisition.working_set.predicate'")).rows, [{ actor_type: "human", actor_id: "an operator" }]);
  });

  it("refuses to set aside without a reason in words, and writes nothing", async () => {
    await run({ find: { key: "q3" } });
    const [, bo] = await members();
    for (const reason of [undefined, "", "   ", "—!? 42"]) {
      await assert.rejects(setAside(db, { key: "q3", memberIds: [bo!.id], reason, by: "an operator", trigger: "cli" }), (e: Error) => e instanceof Refused && /with a reason, in words/.test(e.message));
    }
    assert.deepEqual((await members()).map((m) => m.status), ["included", "included"]);
    assert.equal(await runsOf("acquisition.working_set.set_aside"), 0);
  });

  it("is refused by the schema too: a member set aside without a reason in words does not exist", async () => {
    // The counter-check of the guard above: with the runtime's check out of the way, the table still refuses.
    await run({ find: { key: "q3" } });
    const [, bo] = await members();
    for (const reason of [null, "  ", "42 !"]) {
      await assert.rejects(
        client.query("update acquisition.working_set_member set status = 'set_aside', reason = $2 where id = $1", [bo!.id, reason]),
        /working_set_member_set_aside_has_reason/,
      );
    }
  });

  it("sets aside with a reason, in a person's run, and says who", async () => {
    await run({ find: { key: "q3" } });
    const [, bo] = await members();
    const r = await setAside(db, { key: "q3", memberIds: [bo!.id], reason: "  met at a conference last week ", by: "an operator", trigger: "cli" });
    assert.equal(r.setAside, 1);
    assert.deepEqual((await members()).map((m) => [m.status, m.reason]), [
      ["included", null],
      ["set_aside", "met at a conference last week"],
    ]);
    assert.deepEqual((await client.query("select actor_type, actor_id from acquisition.working_set_member where id = $1", [bo!.id])).rows, [{ actor_type: "human", actor_id: "an operator" }]);
  });

  it("completes without the company pass: no candidates read, no people searched, and a company the find examined is completed all the same", async () => {
    await run({ find: { key: "q3" } });
    world.searched = [];
    // Were the company pass run, it would fail here; were the cursor read, it would skip open.example.com.
    world.failing.add("candidates");
    const r = await complete();
    assert.equal(r.status, "succeeded", r.stoppedBy);
    assert.deepEqual(world.searched, [], "the people source was asked again");
    assert.deepEqual(world.completed, ["ada", "bo"]);
    assert.deepEqual(await recorded(), ["ada@open.example.com", "bo@open.example.com"]);
    assert.equal(r.companyPass.examined, 0);
    const ids = (await client.query("select id, email from relations.person order by email")).rows as { id: string; email: string }[];
    assert.deepEqual(
      (await members()).map((m) => [m.person_id, m.completed_run_id]),
      ids.map((p) => [p.id, r.runId]),
    );
    assert.deepEqual(r.workingSet, { key: "q3", included: 2, setAside: 0, completed: 2, collected: 2, remainingToSubmit: 0, remainingToResolve: 0, pendingCollect: 0 });
    assert.equal((await client.query("select process_key from core.run where id = $1", [r.runId])).rows[0].process_key, "acquisition.working_set.collect");
  });

  it("completes only members still included and not yet completed: never twice, never one set aside", async () => {
    await run({ find: { key: "q3" } });
    const [, bo] = await members();
    await setAside(db, { key: "q3", memberIds: [bo!.id], reason: "not this quarter", by: "an operator", trigger: "cli" });
    await complete();
    assert.deepEqual(world.completed, ["ada"]);
    await assert.rejects(submitWorkingSet(deps(), req()), (e: Error) => e instanceof Refused && /no member of working set q3 is left to submit/.test(e.message));
    assert.deepEqual(world.completed, ["ada"], "a member was paid for twice");
  });

  it("refuses the completion whole when more members are to complete than it may pay for, before a run is opened", async () => {
    await run({ find: { key: "q3" } });
    await assert.rejects(submitWorkingSet(deps(), req({ maxPeople: 1 })), (e: Error) => e instanceof Refused && /2 members of working set q3 are left to submit, more than the 1/.test(e.message));
    assert.deepEqual(world.completed, []);
    assert.equal(await runsOf("acquisition.working_set.submit"), 0);
  });

  it("reads protection as it stands now, and pays for no member whose company became protected", async () => {
    await run({ find: { key: "q3" } });
    world.protected.push({ domain: "open.example.com", reason: "customer" });
    const r = await complete();
    assert.deepEqual(world.completed, []);
    assert.deepEqual(r.looked.map((l) => [l.outcome, l.detail]), [
      ["protected", "its company is protected now; not completed"],
      ["protected", "its company is protected now; not completed"],
    ]);
    assert.deepEqual(r.protectionHits, [], "a member's company swelled what an entry excluded among candidates (0057)");
    assert.deepEqual((await members()).map((m) => [m.completed_run_id, m.person_id]), [
      [r.runId, null],
      [r.runId, null],
    ]);
  });

  it("does not POST again a member whose submit the provider stopped on", async () => {
    await run({ find: { key: "q3" } });
    world.completionError = "unavailable";
    const r = await submitWorkingSet(deps(), req());
    assert.equal(r.status, "failed");
    assert.equal(r.workingSet?.remainingToSubmit, 1, "a timeout must say how many members are still left to submit");
    assert.deepEqual((await members()).map((m) => m.completed_run_id), [null, null]);
    world.completionError = undefined;
    await submitWorkingSet(deps(), req());
    assert.deepEqual(world.completed, ["ada", "bo"], "a POST that returned no id was submitted again");
    assert.equal(world.completed.filter((h) => h === "ada").length, 1);
  });

  it("marks nothing and records nobody on a dry completion", async () => {
    await run({ find: { key: "q3" } });
    const r = await complete({ dryRun: true });
    assert.deepEqual(world.completed, []);
    assert.deepEqual(r.looked.map((l) => l.outcome), ["simulated", "simulated"]);
    assert.deepEqual((await members()).map((m) => m.completed_run_id), [null, null]);
  });
});

describe("submit, then collect (decision 0101)", { skip: base ? false : "TEST_DATABASE_URL is not set" }, () => {
  const deps = () => ({ db, registry, identity, fingerprints: fingerprinter("T1", { T1: SECRET }, [], identity), now: () => NOW });
  const req = (over: Partial<CompleteRequest> = {}): CompleteRequest => ({
    key: "q3",
    maxPeople: 10,
    want: ["email"],
    protectedMaxAgeMinutes: 60,
    dryRun: false,
    trigger: "cli",
    actor: { type: "human", id: "an operator" },
    ...over,
  });
  const members = async () =>
    (
      await client.query(
        `select m.id, r.display->>'fullName' as name from acquisition.working_set_member m
           join acquisition.sourcing_result r on r.id = m.sourcing_result_id
           join acquisition.working_set s on s.id = m.working_set_id
          where s.key = 'q3' order by r.created_at, r.id`,
      )
    ).rows as { id: string; name: string }[];

  beforeEach(() => {
    world.people = new Map([
      [
        "open.example.com",
        [
          { id: "101", handle: "ada", name: "Ada", title: "Head of Sales", email: "ada@open.example.com" },
          { id: "102", handle: "bo", name: "Bo", title: "Engineer", email: "bo@open.example.com" },
        ],
      ],
    ]);
  });

  it("writes the ledger and commits it before the POST", async () => {
    await run({ find: { key: "q3" } });
    const url = new URL(base!);
    url.pathname = `/${database}`;
    const other = new Client({ connectionString: url.toString() });
    await other.connect();
    const original = enrichment.submit.bind(enrichment);
    enrichment.submit = async (request, ctx) => {
      const rows = (await other.query("select job_id, id_missing from acquisition.working_set_job")).rows as { job_id: string | null }[];
      assert.ok(rows.some((r) => r.job_id === null), "the POST ran before the ledger row was committed");
      return original(request, ctx);
    };
    try {
      await submitWorkingSet(deps(), req());
    } finally {
      enrichment.submit = original;
      await other.end();
    }
  });

  it("submit is idempotent, returns how many remain, and a second call does not POST again", async () => {
    await run({ find: { key: "q3" } });
    const first = await submitWorkingSet(deps(), req());
    assert.equal(first.workingSet?.remainingToSubmit, 0);
    assert.equal(first.workingSet?.pendingCollect, 2);
    assert.equal(first.workingSet?.submitted, 2);
    assert.equal(first.workingSet?.completed, 0, "submit named what it posted as completed");
    assert.equal(first.workingSet?.collected, undefined);
    assert.deepEqual(first.spent, [], "submit cannot report a completion spend: the source bills on the result");
    assert.equal(first.workingSet?.remainingToResolve, 0);
    assert.deepEqual(world.completed, ["ada", "bo"]);
    await assert.rejects(submitWorkingSet(deps(), req()), (e: Error) => e instanceof Refused && /no member of working set q3 is left to submit/.test(e.message));
    assert.deepEqual(world.completed, ["ada", "bo"], "a second submit POSTed again");
    const collected = await collectWorkingSet(deps(), req());
    assert.equal(collected.workingSet?.completed, 2);
    assert.equal(collected.workingSet?.collected, 2);
    assert.equal(collected.workingSet?.submitted, undefined);
    assert.deepEqual(await recorded(), ["ada@open.example.com", "bo@open.example.com"]);
  });

  it("refuses a second spend while one is open, naming the run", async () => {
    await run({ find: { key: "q3" } });
    const open = await openRun(db, { processKey: "acquisition.working_set.submit", trigger: "cli", actor: { type: "human" }, dryRun: false });
    const setId = (await client.query("select id from acquisition.working_set where key = 'q3'")).rows[0].id as string;
    await client.query("insert into acquisition.working_set_spend (working_set_id, run_id) values ($1, $2)", [setId, open.id]);
    await assert.rejects(submitWorkingSet(deps(), req()), (e: Error) => e instanceof Refused && e.message.includes(open.id));
    assert.deepEqual(world.completed, []);
  });

  it("a POST that returns no id is not submitted again", async () => {
    await run({ find: { key: "q3" } });
    world.submitWithoutId = true;
    const r = await submitWorkingSet(deps(), req());
    assert.equal(r.status, "failed");
    assert.equal(r.workingSet?.remainingToSubmit, 1, "a POST that returned no id leaves the other members to submit");
    world.submitWithoutId = false;
    await submitWorkingSet(deps(), req());
    assert.deepEqual(world.completed, ["ada", "bo"]);
    assert.equal(world.completed.filter((h) => h === "ada").length, 1, "a POST that returned no id was submitted again");
  });

  it("collect GETs by the stored id, and a second collect does not read a job already collected", async () => {
    await run({ find: { key: "q3" } });
    world.async = true;
    await submitWorkingSet(deps(), req());
    const reads: string[] = [];
    const original = enrichment.read.bind(enrichment);
    enrichment.read = async (jobId, request, ctx) => {
      reads.push(jobId);
      return original(jobId, request, ctx);
    };
    try {
      await collectWorkingSet(deps(), req());
      assert.equal(reads.length, 2);
      await assert.rejects(collectWorkingSet(deps(), req()), (e: Error) => e instanceof Refused && /no job of working set q3 is waiting to be collected/.test(e.message));
      assert.equal(reads.length, 2, "a job already collected was read again");
    } finally {
      enrichment.read = original;
    }
  });

  it("a person adopts an orphan job; collect reads it; submit does not POST that member", async () => {
    await run({ find: { key: "q3" } });
    const [ada] = await members();
    const jobId = "job-orphan-1";
    world.jobs.set(jobId, {
      found: true,
      asOf: NOW.toISOString(),
      attested: { subject: "person", keys: [{ kind: "social_profile_id", network: "net_a", value: "101" }, { kind: "email", value: "ada@open.example.com" }] },
      cost: { amount: 1, unit: "credits" },
    });
    world.async = true;
    await adoptWorkingSetJob({ db }, { key: "q3", memberId: ada!.id, jobId, trigger: "cli", actor: { type: "human", id: "an operator" } });
    const submitted = await submitWorkingSet(deps(), req());
    assert.deepEqual(world.completed, ["bo"], "submit POSTed a member whose job a person had adopted");
    assert.equal(submitted.workingSet?.remainingToSubmit, 0);
    await collectWorkingSet(deps(), req());
    assert.deepEqual(await recorded(), ["ada@open.example.com", "bo@open.example.com"]);
  });

  it("abandoning marks the run abandoned, not cancelled, and releases the spend", async () => {
    await run({ find: { key: "q3" } });
    const open = await openRun(db, { processKey: "acquisition.working_set.submit", trigger: "cli", actor: { type: "human" }, dryRun: false });
    const setId = (await client.query("select id from acquisition.working_set where key = 'q3'")).rows[0].id as string;
    await client.query("insert into acquisition.working_set_spend (working_set_id, run_id) values ($1, $2)", [setId, open.id]);
    await abandonOrphanRun(db, { runId: open.id, reason: "the host died during the wait", actor: { type: "human", id: "an operator" } });
    const row = (await client.query("select status, error from core.run where id = $1", [open.id])).rows[0];
    assert.equal(row.status, "abandoned");
    assert.equal(row.error, "the host died during the wait");
    assert.deepEqual((await client.query("select run_id from acquisition.working_set_spend")).rows, []);
    await submitWorkingSet(deps(), req());
    assert.deepEqual(world.completed, ["ada", "bo"]);
  });

  it("complete refuses: completing submits, then collects", async () => {
    await run({ find: { key: "q3" } });
    await assert.rejects(completeWorkingSet(deps(), req()), (e: Error) => e instanceof Refused && /completing submits, then collects/.test(e.message));
  });
});

describe("submit resolves the handle the find did not write (decision 0104)", { skip: base ? false : "TEST_DATABASE_URL is not set" }, () => {
  const deps = () => ({ db, registry, identity, fingerprints: fingerprinter("T1", { T1: SECRET }, [], identity), now: () => NOW });
  const req = (over: Partial<CompleteRequest> = {}): CompleteRequest => ({
    key: "q3",
    maxPeople: 10,
    want: ["email"],
    protectedMaxAgeMinutes: 60,
    dryRun: false,
    trigger: "cli",
    actor: { type: "human", id: "an operator" },
    ...over,
  });

  beforeEach(() => {
    world.findWithoutHandle = true;
    world.people = new Map([
      [
        "open.example.com",
        [
          { id: "101", handle: "ada", name: "Ada", title: "Head of Sales", email: "ada@open.example.com" },
          { id: "102", handle: "bo", name: "Bo", title: "Engineer", email: "bo@open.example.com" },
        ],
      ],
    ]);
  });

  it("a dry submit announces the resolutions it would make, and resolves nothing", async () => {
    await run({ find: { key: "q3" } });
    const r = await submitWorkingSet(deps(), req({ dryRun: true }));
    assert.equal(r.status, "succeeded", r.stoppedBy);
    assert.deepEqual(world.resolved, [], "a dry submit resolved a handle");
    assert.equal(r.workingSet?.wouldResolve, 2);
    assert.deepEqual(r.workingSet?.resolutionCost, { amount: 2, unit: "credits" });
    assert.ok(r.looked.every((l) => /would resolve the handle at 1 credits/.test(l.detail ?? "")), JSON.stringify(r.looked.map((l) => l.detail)));
    assert.deepEqual(r.spent, []);
  });

  it("commits each handle before the POST, and a later submit does not resolve it again", async () => {
    await run({ find: { key: "q3" } });
    const url = new URL(base!);
    url.pathname = `/${database}`;
    const other = new Client({ connectionString: url.toString() });
    await other.connect();
    const original = enrichment.submit.bind(enrichment);
    enrichment.submit = async (request, ctx) => {
      const rows = (await other.query("select handle from acquisition.working_set_resolution")).rows as { handle: string | null }[];
      const handle = request.identity.keys.find((k) => k.kind === "social_profile_handle")?.value;
      assert.ok(handle && rows.some((r) => r.handle === handle), "the POST ran before the resolved handle was committed");
      return original(request, ctx);
    };
    try {
      const first = await submitWorkingSet(deps(), req());
      assert.equal(first.status, "succeeded", first.stoppedBy);
      assert.deepEqual(world.resolved, ["ref-101", "ref-102"]);
      assert.equal(first.workingSet?.resolved, 2);
      assert.equal(first.workingSet?.remainingToSubmit, 0);
      assert.equal(first.workingSet?.remainingToResolve, 0);
      assert.deepEqual(first.spent, [{ provider: "memory-people", amount: 2, unit: "credits" }]);
    } finally {
      enrichment.submit = original;
      await other.end();
    }
    world.resolved = [];
    await collectWorkingSet(deps(), req());
    assert.deepEqual(world.resolved, [], "collect resolved a handle");
  });

  it("a submit killed after a handle was committed does not pay for that resolution again", async () => {
    await run({ find: { key: "q3" } });
    const original = enrichment.submit.bind(enrichment);
    let posts = 0;
    enrichment.submit = async (request, ctx) => {
      posts++;
      if (posts === 1) throw new Error("the host died before the first POST");
      return original(request, ctx);
    };
    try {
      await assert.rejects(submitWorkingSet(deps(), req()), /the host died before the first POST/);
    } finally {
      enrichment.submit = original;
    }
    assert.deepEqual(world.resolved, ["ref-101"]);
    const handles = (await client.query("select handle from acquisition.working_set_resolution order by handle")).rows as { handle: string }[];
    assert.deepEqual(handles.map((r) => r.handle), ["ada"]);
    world.resolved = [];
    const second = await submitWorkingSet(deps(), req());
    assert.equal(second.status, "succeeded", second.stoppedBy);
    assert.deepEqual(world.resolved, ["ref-102"], "a committed handle was resolved again");
    assert.equal(second.workingSet?.remainingToResolve, 0);
    assert.equal(second.workingSet?.remainingToSubmit, 0);
  });

  it("remainingToSubmit says whether calling again pays for resolution", async () => {
    await run({ find: { key: "q3" } });
    const original = peopleSource.resolveHandle!.bind(peopleSource);
    let n = 0;
    peopleSource.resolveHandle = async (request, ctx) => {
      n++;
      if (n === 2) return { ok: false, error: { code: "unavailable", message: "resolution timed out", retryable: true } };
      return original(request, ctx);
    };
    try {
      const first = await submitWorkingSet(deps(), req());
      assert.equal(first.status, "failed");
      assert.equal(first.workingSet?.remainingToSubmit, 1);
      assert.equal(first.workingSet?.remainingToResolve, 1, "the operator cannot tell whether calling again pays for resolution");
    } finally {
      peopleSource.resolveHandle = original;
    }
  });

  it("a resolution that fails is a refusal, and is not resolved again", async () => {
    await run({ find: { key: "q3" } });
    world.resolveFail.add("ref-101");
    const first = await submitWorkingSet(deps(), req());
    assert.equal(first.status, "succeeded", first.stoppedBy);
    assert.ok(first.looked.some((l) => l.outcome === "unreachable" && /no longer resolves/.test(l.detail ?? "")), JSON.stringify(first.looked));
    assert.deepEqual(world.completed, ["bo"]);
    world.resolved = [];
    await assert.rejects(submitWorkingSet(deps(), req()), (e: Error) => e instanceof Refused && /no member of working set q3 is left to submit/.test(e.message));
    assert.deepEqual(world.resolved, [], "a refused resolution was tried again");
  });
});

describe("a list from a working set (decision 0100)", { skip: base ? false : "TEST_DATABASE_URL is not set" }, () => {
  const deps = () => ({ db, registry, identity, fingerprints: fingerprinter("T1", { T1: SECRET }, [], identity), now: () => NOW });
  const req = (over: Partial<CompleteRequest> = {}): CompleteRequest => ({
    key: "q3",
    maxPeople: 10,
    want: ["email"],
    protectedMaxAgeMinutes: 60,
    dryRun: false,
    trigger: "cli",
    actor: { type: "human", id: "an operator" },
    ...over,
  });
  const complete = async (over: Partial<CompleteRequest> = {}) => {
    const r = req(over);
    await submitWorkingSet(deps(), r);
    return collectWorkingSet(deps(), r);
  };
  const memberIds = async () =>
    (await client.query("select m.id, m.sealed_in_list_id from acquisition.working_set_member m join acquisition.sourcing_result r on r.id = m.sourcing_result_id order by r.created_at, r.id")).rows as { id: string; sealed_in_list_id: string | null }[];
  const listOf = async (key: string) =>
    (await client.query("select l.id, l.query, l.sealed_at is not null as sealed, array(select person_id from relations.list_member where list_id = l.id order by person_id) as people from relations.list l where key = $1", [key])).rows[0] as
      | { id: string; query: Record<string, unknown>; sealed: boolean; people: string[] }
      | undefined;
  const personId = async (email: string) => (await client.query("select id from relations.person where email = $1", [email])).rows[0].id as string;

  beforeEach(() => {
    world.people = new Map([
      [
        "open.example.com",
        [
          { id: "101", handle: "ada", name: "Ada", title: "Head of Sales", email: "ada@open.example.com" },
          { id: "102", handle: "bo", name: "Bo", title: "Head of Product", email: "bo@open.example.com" },
          { id: "103", handle: "cy", name: "Cy", title: "Engineer", email: "cy@open.example.com" },
        ],
      ],
    ]);
  });

  it("seals the included members a completion recorded, copies where they came from into the list's query, and marks them sealed", async () => {
    await run({ find: { key: "q3" } });
    await applyPredicate(db, { key: "q3", predicate: { titleContains: "head" }, by: "an operator", trigger: "cli" });
    await complete();
    const [, , cy] = await memberIds();
    const r = await constituteFromWorkingSet(db, { key: "q3", listKey: "october", by: "an operator", trigger: "cli" });
    assert.equal(r.members, 2);
    const made = await listOf("october");
    const [ada, bo] = [await personId("ada@open.example.com"), await personId("bo@open.example.com")];
    assert.equal(made?.sealed, true);
    assert.deepEqual(made?.people, [ada, bo].sort());
    assert.deepEqual(made?.query, {
      from: "acquisition.working_set",
      key: "q3",
      predicates: [{ titleContains: "head" }],
      setAside: [{ member: cy!.id, reason: 'set aside by the predicate: the title "Engineer" does not contain "head"' }],
      included: [ada, bo],
    });
    assert.deepEqual((await memberIds()).map((m) => m.sealed_in_list_id), [made!.id, made!.id, null]);
  });

  it("makes a second list of only what the first did not seal, and refuses a seal with nobody left", async () => {
    await run({ find: { key: "q3" } });
    const [, , cy] = await memberIds();
    await setAside(db, { key: "q3", memberIds: [cy!.id], reason: "an engineer, not a buyer", by: "an operator", trigger: "cli" });
    // Bo's job is still pending: Ada alone is recorded, and sealed first.
    world.async = true;
    world.pending.add("bo");
    assert.equal((await complete()).status, "succeeded");
    const first = await constituteFromWorkingSet(db, { key: "q3", listKey: "first", by: "an operator", trigger: "cli" });
    assert.equal(first.members, 1);
    world.pending.clear();
    await collectWorkingSet(deps(), req());
    const second = await constituteFromWorkingSet(db, { key: "q3", listKey: "second", by: "an operator", trigger: "cli" });
    assert.equal(second.members, 1);
    assert.deepEqual((await listOf("first"))?.people, [await personId("ada@open.example.com")]);
    assert.deepEqual((await listOf("second"))?.people, [await personId("bo@open.example.com")]);
    await assert.rejects(constituteFromWorkingSet(db, { key: "q3", listKey: "third", by: "an operator", trigger: "cli" }), (e: Error) => e instanceof Refused && /every recorded member of working set q3 is already sealed/.test(e.message));
    assert.equal(await listOf("third"), undefined);
  });

  it("refuses a seal when a completion answered for every included member and recorded none as a person", async () => {
    world.people.set("open.example.com", [
      { id: "101", handle: "ada", name: "Ada", title: "Head of Sales", email: "ada@elsewhere.example.net" },
      { id: "102", handle: "bo", name: "Bo", title: "Head of Product", email: "bo@elsewhere.example.net" },
    ]);
    await run({ find: { key: "q3" } });
    await complete();
    const members = (await client.query("select status, completed_run_id is not null as completed, person_id is not null as recorded, sealed_in_list_id is not null as sealed from acquisition.working_set_member")).rows as {
      status: string;
      completed: boolean;
      recorded: boolean;
      sealed: boolean;
    }[];
    assert.deepEqual(
      members.map((m) => [m.status, m.completed, m.recorded, m.sealed]),
      [
        ["included", true, false, false],
        ["included", true, false, false],
      ],
      "the three conditions the old refusal named all hold; personId is what is missing",
    );
    await assert.rejects(constituteFromWorkingSet(db, { key: "q3", listKey: "october", by: "an operator", trigger: "cli" }), (e: Error) => e instanceof Refused && /no included member of working set q3 was recorded as a person/.test(e.message));
    assert.equal(await listOf("october"), undefined);
  });

  it("refuses a list key already taken, and leaves the members unsealed", async () => {
    await run({ find: { key: "q3" } });
    await complete();
    await constituteFromWorkingSet(db, { key: "q3", listKey: "october", by: "an operator", trigger: "cli" });
    await client.query("update acquisition.working_set_member set sealed_in_list_id = null");
    await assert.rejects(constituteFromWorkingSet(db, { key: "q3", listKey: "october", by: "an operator", trigger: "cli" }), (e: Error) => e instanceof Refused && /a list october already exists/.test(e.message));
    assert.deepEqual((await memberIds()).map((m) => m.sealed_in_list_id), [null, null, null]);
  });

  it("keeps a sealed list as it is: a sealed member cannot be set aside, by the runtime or by the schema", async () => {
    await run({ find: { key: "q3" } });
    await complete();
    await constituteFromWorkingSet(db, { key: "q3", listKey: "october", by: "an operator", trigger: "cli" });
    const [ada] = await memberIds();
    await assert.rejects(setAside(db, { key: "q3", memberIds: [ada!.id], reason: "changed my mind", by: "an operator", trigger: "cli" }), (e: Error) => e instanceof Refused && /a sealed list does not change/.test(e.message));
    await assert.rejects(client.query("update acquisition.working_set_member set status = 'set_aside', reason = 'changed my mind' where id = $1", [ada!.id]), /working_set_member_sealed_is_included/);
  });

  it("lists the set with what it holds", async () => {
    await run({ find: { key: "q3", predicate: { titleContains: "head" } } });
    await complete();
    await constituteFromWorkingSet(db, { key: "q3", listKey: "october", by: "an operator", trigger: "cli" });
    const [set] = await listWorkingSets(db);
    assert.deepEqual([set?.key, set?.included, set?.setAside, set?.completed, set?.recorded, set?.sealed], ["q3", 2, 1, 2, 2, 2]);
  });
});
