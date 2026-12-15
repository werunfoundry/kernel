#!/usr/bin/env node
/**
 * kernel-draft — propose drafts from a sealed list (decision 0050's run 1),
 * run from an instance's root.
 *
 *   kernel-draft --list <key> --experiment <id> --template <id> --autonomy-after <n>
 *   kernel-draft … --live
 *   kernel-draft … --live --scheduled
 *
 * The list must already be sealed. The template belongs to the experiment.
 * The composer is the template's own subject and body: the engine does not
 * write copy (0027). Approval does not move here — `kernel-approve` stays
 * the person's act at a terminal.
 *
 * A dry run unless `--live` is given. `--scheduled` records the run as the
 * schedule's (`cron` / `system`); without it, `cli` / `human` (0089).
 *
 * Exits 0 when the run succeeded, 1 otherwise.
 */

import { existsSync } from "node:fs";
import { join } from "node:path";

import { boot } from "@werunfoundry/core/runtime/boot";
import { connect, namedDatabase } from "@werunfoundry/core/runtime/connect";

import { draftFromList } from "../runtime/send.js";

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const value = (name: string) => args.flatMap((a, i) => (a === `--${name}` && args[i + 1] ? [args[i + 1]!] : []))[0];

/** The template's text, unchanged: the engine does not write copy. */
const compose = (_person: { personId: string; email?: string; fullName?: string }, t: { channel: string; step: number; subject?: string; body: string }) => ({
  ...(t.subject ? { subject: t.subject } : {}),
  body: t.body,
});

async function main(): Promise<number> {
  const root = process.cwd();
  const envFile = join(root, ".env");
  if (existsSync(envFile)) process.loadEnvFile(envFile);

  const listKey = value("list");
  const experimentId = value("experiment");
  const templateId = value("template");
  const autonomyAfter = Number(value("autonomy-after"));
  if (!listKey || !experimentId || !templateId || !(Number.isInteger(autonomyAfter) && autonomyAfter >= 1)) {
    console.log("draft: --list, --experiment, --template and --autonomy-after (a whole number, at least 1) are required.");
    return 1;
  }

  const booted = await boot({ root, env: process.env });
  if (!booted.ok) {
    for (const i of booted.issues) console.log(`  ✖ ${i.at.replace(`${root}/`, "")}\n      ${i.message}`);
    console.log("\ndraft: boot refused. Nothing was opened or called.");
    return 1;
  }
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.log("draft: DATABASE_URL is not set — a run must be recorded.");
    return 1;
  }

  let connection;
  try {
    console.log(namedDatabase(url));
    connection = await connect(url, root, "draft");
  } catch (error) {
    console.log(`draft: cannot reach the database — ${(error as Error).message}`);
    return 1;
  }
  try {
    let report;
    try {
      report = await draftFromList(connection.db, booted.fingerprints, {
        listKey,
        experimentId,
        templateId,
        compose,
        gate: { autonomyAfter },
        dryRun: !flag("live"),
        trigger: flag("scheduled") ? "cron" : "cli",
        actor: { type: flag("scheduled") ? "system" : "human" },
      });
    } catch (error) {
      const cause = (error as Error).cause;
      console.log(`draft: ${cause instanceof Error ? cause.message : (error as Error).message.split("\n")[0]}`);
      console.log("     have the engine's migrations been applied, and is the list sealed?");
      return 1;
    }

    // Scheduled runs keep counts; person lines stay at the terminal.
    const peopleDetail = !flag("scheduled");
    console.log(`run: ${report.runId} — ${report.dryRun ? "dry run" : "live"} — ${report.status}`);
    if (report.stoppedBy) console.log(`  stopped: ${report.stoppedBy}`);
    console.log(`  drafted: ${report.drafted.length}`);
    if (peopleDetail) {
      for (const d of report.drafted) {
        console.log(`    + ${d.personId}${d.draftId ? ` → ${d.draftId}` : ""} (${d.outcome})`);
      }
    }
    if (report.skipped.length > 0) {
      console.log(`  skipped: ${report.skipped.length}`);
      if (peopleDetail) {
        for (const s of report.skipped) {
          const who = s.member.personId ?? s.member.companyId ?? "?";
          console.log(`    - ${who}: ${s.reason}`);
        }
      }
    }
    return report.status === "succeeded" ? 0 : 1;
  } finally {
    await connection.end().catch(() => {});
  }
}

process.exitCode = await main();
