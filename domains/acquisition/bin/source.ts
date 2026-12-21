#!/usr/bin/env node
/**
 * kernel-source — the sourcing path (decision 0031), run from an instance's
 * root, usually as `pnpm source -- --max-age 60 --max-people 10 --want email`.
 *
 * A dry run unless `--live` is given. A dry run does not call the people
 * source, submits no paid completion, and records nobody; it announces the
 * companies it would examine, the billed results, and the search cost (0103).
 * The target-list reads of that rehearsal still bill the warehouse. A
 * live run pays for searches and completions — at most `--max-people`
 * people — and records the people it keeps. It enrols nobody, in either
 * mode.
 *
 *   --max-age <min>       how old the protected set may be; required
 *   --max-people <n>      the most people completed, and so paid for; required
 *   --want <kind>         a key kind a kept person must have; repeatable; default email
 *   --per-company <n>     how many people to look up at each company; default
 *                         the page the people-source adapter declared; cannot
 *                         exceed that page (0103)
 *   --limit <n>           how many candidate companies to read
 *   --live                actually pay for completions and record people
 *   --scheduled           record the run as the schedule's (`cron` / `system`);
 *                         without it, `cli` / `human` (decision 0089)
 *
 * A find, then its completion (decisions 0100, 0101):
 *
 *   --find <set>          stop after the free exclusions: pay for the search,
 *                         not for completion, and live, make working set
 *                         <set> of everyone found
 *   --description "<what>"        what the set is for
 *   --title-contains <text>       a predicate applied at the door: who does
 *   --company-domain-is <domain>  not meet it is in the set, set aside
 *   --submit <set>        post one job per member still to ask, write the
 *                         ledger, return how many remain; a second call sees
 *                         only members with no identifier (0101)
 *   --collect <set>       read each recorded job and write what came back;
 *                         spends nothing
 *   --complete <set>      refused: completing submits, then collects (0101)
 *   --adopt <set>         a person gives a job id for one member:
 *                         --member <id> --job <id>
 *   --abandon <run>       close a run the host left running, with --reason
 *
 * Exits 0 when the run succeeded, 1 otherwise.
 */

import { existsSync } from "node:fs";
import { join } from "node:path";

import { boot } from "@werunfoundry/core/runtime/boot";
import { connect, namedDatabase } from "@werunfoundry/core/runtime/connect";

import { abandonOrphanRun, adoptWorkingSetJob, collectWorkingSet, submitWorkingSet } from "../runtime/complete.js";
import type { Looked, SourceReport } from "../runtime/source.js";
import { source } from "../runtime/source.js";
import { Refused } from "../runtime/working-set.js";

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const values = (name: string) => args.flatMap((a, i) => (a === `--${name}` && args[i + 1] ? [args[i + 1]!] : []));
const value = (name: string) => values(name)[0];

const who = (l: Looked) =>
  l.person?.keys.find((k) => k.kind === "email")?.value ??
  l.person?.keys.find((k) => k.kind === "social_profile_handle")?.value ??
  l.person?.keys[0]?.value ??
  l.company.domain ??
  l.company.name ??
  "?";
const money = (xs: { provider: string; amount: number; unit: string }[]) =>
  xs.length === 0 ? "nothing reported" : xs.map((x) => `${x.amount} ${x.unit} at ${x.provider}`).join(", ");

async function main(): Promise<number> {
  const root = process.cwd();
  const envFile = join(root, ".env");
  if (existsSync(envFile)) process.loadEnvFile(envFile);

  const abandonId = value("abandon");
  const maxAge = Number(value("max-age"));
  const maxPeople = Number(value("max-people"));
  if (!abandonId && (!(maxAge > 0) || !(Number.isInteger(maxPeople) && maxPeople > 0))) {
    console.log("source: --max-age (minutes) and --max-people are required: there is no default age for protection, nor a default number of paid lookups.");
    return 1;
  }

  const booted = await boot({ root, env: process.env });
  if (!booted.ok) {
    for (const i of booted.issues) console.log(`  ✖ ${i.at.replace(`${root}/`, "")}\n      ${i.message}`);
    console.log("\nsource: boot refused. Nothing was opened or called.");
    return 1;
  }
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.log("source: DATABASE_URL is not set — a run must be recorded.");
    return 1;
  }

  let connection;
  try {
    console.log(namedDatabase(url));
    connection = await connect(url, root, "source");
  } catch (error) {
    console.log(`source: cannot reach the database — ${(error as Error).message}`);
    return 1;
  }
  try {
    const limit = Number(value("limit"));
    const perCompany = Number(value("per-company"));
    const findKey = value("find");
    const completeKey = value("complete");
    const submitKey = value("submit");
    const collectKey = value("collect");
    const adoptKey = value("adopt");
    const acts = [findKey, completeKey, submitKey, collectKey, adoptKey, abandonId].filter(Boolean);
    if (acts.length > 1) {
      console.log("source: --find, --submit, --collect, --adopt, --abandon and --complete are separate acts: one at a time.");
      return 1;
    }
    if (completeKey) {
      console.log("source: completing submits, then collects (0101): --submit the set, then --collect it.");
      return 1;
    }
    const predicate = {
      ...(value("title-contains") ? { titleContains: value("title-contains")! } : {}),
      ...(value("company-domain-is") ? { companyDomainIs: value("company-domain-is")! } : {}),
    };
    if (!findKey && (Object.keys(predicate).length > 0 || value("description"))) {
      console.log("source: --description, --title-contains and --company-domain-is describe the set a --find makes; without --find there is none.");
      return 1;
    }
    const deps = { db: connection.db, registry: booted.registry, identity: booted.identity, fingerprints: booted.fingerprints };
    const hostCeiling = booted.manifest.surface?.completeCeiling;
    const findCeiling = booted.manifest.findCeiling;
    const hostPerCompany = booted.manifest.peoplePerCompany;
    const common = {
      maxPeople,
      want: values("want").length ? values("want") : ["email"],
      protectedMaxAgeMinutes: maxAge,
      dryRun: !flag("live"),
      trigger: flag("scheduled") ? ("cron" as const) : ("cli" as const),
      actor: { type: flag("scheduled") ? ("system" as const) : ("human" as const) },
    };
    if (abandonId) {
      try {
        await abandonOrphanRun(connection.db, { runId: abandonId, reason: value("reason") ?? "", actor: { type: "human" } });
        console.log(`source: run ${abandonId} abandoned.`);
        return 0;
      } catch (error) {
        if (error instanceof Refused) {
          console.log(`source: ${error.message}.`);
          return 1;
        }
        throw error;
      }
    }
    if (adoptKey) {
      const memberId = value("member");
      const jobId = value("job");
      if (!memberId || !jobId) {
        console.log("source: --adopt names --member and --job: a person gives a job id for one member.");
        return 1;
      }
      try {
        const adopted = await adoptWorkingSetJob(
          { db: connection.db },
          { key: adoptKey, memberId, jobId, trigger: "cli", actor: { type: "human" } },
        );
        console.log(`source: job ${jobId} adopted for member ${memberId}; run ${adopted.runId}. Collect it.`);
        return 0;
      } catch (error) {
        if (error instanceof Refused) {
          console.log(`source: ${error.message}.`);
          return 1;
        }
        throw error;
      }
    }
    let report: SourceReport;
    try {
      report = submitKey
        ? await submitWorkingSet(deps, { ...common, key: submitKey })
        : collectKey
          ? await collectWorkingSet(deps, { ...common, key: collectKey })
          : await source(deps, {
            ...common,
            ...(typeof hostCeiling === "number" ? { completeCeiling: hostCeiling } : {}),
            ...(typeof findCeiling === "number" ? { findCeiling } : {}),
            ...(limit > 0 ? { query: { limit } } : {}),
            ...(perCompany > 0 ? { peoplePerCompany: perCompany } : typeof hostPerCompany === "number" ? { peoplePerCompany: hostPerCompany } : {}),
            ...(findKey
              ? {
                  find: {
                    key: findKey,
                    ...(value("description") ? { description: value("description")! } : {}),
                    ...(Object.keys(predicate).length > 0 ? { predicate } : {}),
                  },
                }
              : {}),
          });
    } catch (error) {
      if (error instanceof Refused) {
        console.log(`source: ${error.message}. Nothing was paid for.`);
        return 1;
      }
      const cause = (error as Error).cause;
      console.log(`source: ${cause instanceof Error ? cause.message : (error as Error).message.split("\n")[0]}`);
      console.log("     have the engine's migrations been applied, and is every contract bound?");
      return 1;
    }

    // Scheduled runs keep accounts and counts; person lines stay at the terminal.
    const peopleDetail = !flag("scheduled");
    const list = (title: string, these: Looked[], people = false) => {
      if (these.length === 0) return;
      console.log(`    ${title}: ${these.length}`);
      if (people && !peopleDetail) return;
      for (const l of these) console.log(`      - ${who(l)}: ${l.detail}`);
    };
    const by = (pass: Looked["pass"], outcome: Looked["outcome"]) => report.looked.filter((l) => l.pass === pass && l.outcome === outcome);
    const companyExcluded = report.looked.filter((l) => l.pass === "company" && l.outcome !== "not_reached");
    const kept = by("person", "kept");

    console.log(`run: ${report.runId} — ${report.dryRun ? "dry run" : "live"} — ${report.status}`);
    if (report.stoppedBy) console.log(`  stopped: ${report.stoppedBy}`);
    console.log(`  protected accounts read: ${report.protectedAccounts} distinct, from ${report.protectedRows} rows`);
    // What each protected entry excluded in this run (0044): one excluding dozens is the first sign of a bad entry.
    if (report.protectionHits.length > 0) {
      console.log(`  protection excluded, by entry: ${report.protectionHits.map((h) => `${h.entry} (${h.candidates})`).join(", ")}`);
    }
    if (report.protection) {
      const p = report.protection;
      console.log(`    matched on ${p.surface.domains} domains and ${p.surface.companyIds} company ids; ${p.unkeyedRowsOfCoveredCustomers} rows with no key, of customers protected through another row`);
      if (p.uncovered.length > 0) {
        console.log(`    ! protected by nothing, acknowledged as uncovered: ${p.uncovered.length}`);
        for (const u of p.uncovered) console.log(`      - ${u.customerId}${u.name ? ` (${u.name})` : ""}: ${u.rows} row${u.rows === 1 ? "" : "s"}, no key`);
      }
    }
    const setKey = submitKey ?? collectKey;
    // A submit or a collect runs no company pass: the find examined the companies (0100, 0101).
    if (setKey) {
      console.log(`  working set ${setKey}: members taken: ${report.peopleTaken} of at most ${maxPeople}; sent to an enrichment source: ${report.completions}`);
    } else {
      console.log(`  candidates: ${report.candidates}`);
      const c = report.companyPass;
      console.log(
        `  company pass: ${c.survived} of ${c.wanted} wanted survived; ${c.examined} examined; ${c.skippedAsExamined} skipped, examined by an earlier run; ${c.skippedAsDuplicate} skipped, already taken in this run` +
          (c.exhausted ? " — the candidates ran out first" : ""),
      );
      console.log(`  company pass, before anything was spent — excluded: ${companyExcluded.length}`);
      for (const o of ["protected", "unreadable_key", "known_to_crm", "unreachable"] as const) list(o, by("company", o));
      const a = report.avoidedByCompanyPass;
      console.log(`    spared: ${a.peopleSearches} people searches, and at most ${a.completionsAtMost} completions`);
      list("not reached, the ceiling came first", by("company", "not_reached"));
      if (report.rehearsal) {
        const r = report.rehearsal;
        console.log(`  rehearsal, people source not called: ${r.companies.length} companies, ${r.billedResults} billed results, ${r.cost.amount} ${r.cost.unit}`);
        if (peopleDetail) for (const domain of r.companies) console.log(`      - ${domain}`);
      } else {
        console.log(`  people searches: ${report.peopleSearches}; people taken: ${report.peopleTaken} of at most ${maxPeople}; sent to an enrichment source: ${report.completions}`);
      }
    }
    // A protected person is excluded before paying when an address the
    // people source gave is protected, after completion when one it added is.
    const protectedBefore = by("person", "protected").filter((l) => /not completed/.test(l.detail));
    const protectedAfter = by("person", "protected").filter((l) => !/not completed/.test(l.detail));
    console.log(`  before paying — excluded: ${report.avoidedBeforeCompletion}, each one completion spared`);
    list("duplicate", by("person", "duplicate"), true);
    list("protected", protectedBefore, true);
    const personPass = [...protectedAfter, ...by("person", "off_target"), ...by("person", "known_to_crm"), ...by("person", "opted_out")];
    console.log(`  person pass, after completion — excluded: ${personPass.length}; already paid for, see below`);
    list("protected", protectedAfter, true);
    list("off_target", by("person", "off_target"), true);
    list("known_to_crm", by("person", "known_to_crm"), true);
    list("opted_out", by("person", "opted_out"), true);
    for (const o of ["incomplete", "unreachable", "not_reached", "simulated"] as const) list(o, by("person", o), true);
    if (findKey) {
      list("found, not completed", by("person", "found"), true);
      const w = report.workingSet;
      console.log(w ? `  working set ${w.key}: ${w.included} included, ${w.setAside} set aside` : "  dry run — no working set was made");
      if (typeof hostCeiling === "number") {
        console.log(`  host completeCeiling: ${hostCeiling}${w && w.included > hostCeiling ? " — more included than the ceiling; a surface cannot submit this set" : ""}`);
      }
    } else {
      console.log(`  ${report.dryRun ? "would keep" : "kept"}: ${kept.length}`);
    }
    if (setKey && report.workingSet) {
      const w = report.workingSet;
      console.log(`  working set ${w.key}: ${w.completed ?? 0} completed; ${w.included} included, ${w.setAside} set aside`);
      if (typeof w.submitted === "number") console.log(`  this submit posted: ${w.submitted}`);
      if (typeof w.collected === "number") console.log(`  this collect answered for: ${w.collected}`);
      if (typeof w.remainingToSubmit === "number") console.log(`  still to submit: ${w.remainingToSubmit}`);
      if (typeof w.remainingToResolve === "number") console.log(`  of which still to resolve: ${w.remainingToResolve}`);
      if (typeof w.wouldResolve === "number") {
        const cost = w.resolutionCost ? ` at ${w.resolutionCost.amount} ${w.resolutionCost.unit}` : "";
        console.log(`  would resolve: ${w.wouldResolve}${cost}`);
      }
      if (typeof w.resolved === "number") console.log(`  this submit resolved: ${w.resolved}`);
      if (typeof w.pendingCollect === "number") console.log(`  waiting to be collected: ${w.pendingCollect}`);
    }
    if (peopleDetail) {
      for (const l of kept) {
        const said = l.said?.map((s) => `${s.key.value} ${s.status}`).join(", ");
        console.log(`    + ${who(l)}${said ? ` (${said})` : ""}`);
      }
    }
    // Collect bills completion. Submit bills resolution when the find wrote
    // no handle (0104). An empty spent on submit with no resolution is not a fact.
    if (!submitKey || report.spent.length > 0) {
      console.log(`  spent: ${money(report.spent)}`);
      if (!submitKey) console.log(`  of which on people then excluded: ${money(report.spentOnExcludedPeople)}`);
    }
    if (!report.recorded) console.log("  ! the run row could not be closed; this output is the only record of the run");
    return report.status === "succeeded" && report.recorded ? 0 : 1;
  } finally {
    await connection.end().catch(() => {});
  }
}

process.exitCode = await main();
