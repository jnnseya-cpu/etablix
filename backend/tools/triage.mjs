#!/usr/bin/env node
/**
 * TRIAGE — find what is wrong, decide nothing, change nothing by default.
 *
 *   node backend/tools/triage.mjs              report only
 *   node backend/tools/triage.mjs --fix        apply the fixable classes, verified
 *   node backend/tools/triage.mjs --json       machine-readable, for a cron
 *
 * IT IS DELIBERATELY TWO COMMANDS. A loop that detects and repairs in one
 * motion is a loop nobody reads the output of, and the first time it repairs
 * the wrong thing it will have done so unobserved. Reporting is the default;
 * --fix is typed by a person or by a schedule somebody chose.
 *
 * WHAT IT READS. The repository and the test suite, nothing else. No network
 * except `npm audit`, which goes to the registry. It never reads the live
 * database, never touches backend/data, and never accepts an issue description
 * from outside — there is no input channel to poison, because the only input
 * is the repository's own state.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { FIXES, REPORT_ONLY, runFix, PROTECTED } from "../lib/autofix.js";

const ROOT = path.resolve(import.meta.dirname, "../..");
const args = process.argv.slice(2);
const JSON_OUT = args.includes("--json");
const DO_FIX = args.includes("--fix");

const say = (...a) => { if (!JSON_OUT) console.log(...a); };

/** The full suite, which is the verification every applied fix must pass. */
const runSuite = () => {
  try {
    execFileSync("bash", ["backend/test/run-all.sh"], { cwd: ROOT, stdio: "pipe", timeout: 1800000 });
    return { ok: true };
  } catch (e) {
    const out = String(e.stdout || "") + String(e.stderr || "");
    const failed = [...out.matchAll(/^\s+(\S+)\s+FAILED/gm)].map((m) => m[1]);
    return { ok: false, detail: failed.length ? failed.join(", ") : "suite failed" };
  }
};

const findings = [];
const add = (f) => { findings.push(f); return f; };

say("\n=== detection ===\n");

// 1 · the fixable classes, detected but not applied
for (const fix of FIXES) {
  let found = null;
  try { found = fix.detect(); } catch (e) { found = { evidence: `detector failed: ${String(e.message).slice(0, 120)}` }; }
  if (found) {
    add({ id: fix.id, severity: found.severity || "moderate", fixable: true, what: fix.what, evidence: found.evidence });
    say(`  FOUND     ${fix.id}  —  ${found.evidence || fix.what}`);
  } else {
    say(`  clear     ${fix.id}`);
  }
}

// 2 · the suite, which is report-only when it fails for any other reason
const suite = runSuite();
if (!suite.ok) {
  const covered = findings.some((f) => f.fixable);
  add({
    id: "suite-failure", severity: "high", fixable: false,
    what: REPORT_ONLY.find((r) => r.id === "suite-failure").what,
    evidence: suite.detail + (covered ? " (a fixable class above may account for it — re-run after --fix)" : ""),
  });
  say(`  FOUND     suite-failure  —  ${suite.detail}`);
} else {
  say("  clear     suite — everything passed");
}

// 3 · evidence with an expiry, which no machine may renew
{
  const held = [
    ["professional indemnity", "2027-10-26"],
    ["public liability", "2027-10-26"],
  ];
  const soon = new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10);
  for (const [what, expires] of held) {
    if (expires <= soon) {
      add({ id: "expiring-evidence", severity: "high", fixable: false, what, evidence: `expires ${expires}` });
      say(`  FOUND     expiring-evidence  —  ${what} expires ${expires}`);
    }
  }
  say("  clear     expiring-evidence — nothing held expires inside 60 days");
}

say(`\n=== ${findings.length} finding(s) ===\n`);
for (const f of findings) {
  say(`  ${f.severity.toUpperCase().padEnd(9)} ${f.id.padEnd(22)} ${f.fixable ? "fixable" : "NEEDS A PERSON"}`);
  say(`            ${f.evidence || f.what}`);
}
if (!findings.length) say("  nothing to report");

if (DO_FIX) {
  say("\n=== repair ===\n");
  say(`  ${PROTECTED.length} protected paths; nothing is committed, pushed or deployed by this tool.\n`);
  for (const f of findings.filter((x) => x.fixable)) {
    const r = runFix(f.id, { runSuite });
    f.result = r;
    if (r.applied) say(`  FIXED     ${f.id}  —  ${(r.changed || []).join(", ")}  (suite verified)`);
    else if (r.reverted) say(`  REVERTED  ${f.id}  —  ${r.reason}`);
    else say(`  SKIPPED   ${f.id}  —  ${r.reason}`);
  }
  const applied = findings.filter((x) => x.result && x.result.applied);
  say(applied.length
    ? `\n  ${applied.length} fix(es) applied and verified. NOTHING IS COMMITTED — review the diff, then commit.`
    : "\n  nothing applied.");
}

const needsPerson = findings.filter((f) => !f.fixable);
if (needsPerson.length) {
  say(`\n  ${needsPerson.length} finding(s) need a person: ${needsPerson.map((f) => f.id).join(", ")}`);
}

if (JSON_OUT) console.log(JSON.stringify({ findings, fixed: DO_FIX }, null, 2));
process.exit(findings.some((f) => !f.fixable || !(f.result && f.result.applied)) ? 1 : 0);
