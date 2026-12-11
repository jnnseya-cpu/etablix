/**
 * THREE THINGS THE QUEUE SAID THAT WERE NOT TRUE.
 *
 *   node backend/test/misclassification.test.mjs
 *
 * Reported from the live queue on 11 December 2026. All three are the same
 * species of error — a word that is decisive in our industry and ordinary
 * somewhere else — except the last, which is a word that was true when it was
 * written and stopped being true while nobody looked.
 *
 *   1. A telecoms transmission system filed under Grid and power.
 *   2. A supplier qualification system counted as a construction award.
 *   3. Opportunities still reading "open" after they had closed.
 *
 * EACH IS TESTED IN BOTH DIRECTIONS, because a fix that only suppresses is
 * half a fix: the value of the grid sector is that it catches a 132kV
 * reinforcement, and a veto broad enough to drop a fibre contract will drop
 * that too unless somebody writes the case down.
 */
import fs from "node:fs";
import path from "node:path";
import {
  classify, score, effectiveStage, hasExpired, STAGE_LABEL,
  isTelecoms, isQualificationSystem, PLAINLY_ELECTRICAL,
} from "../lib/signals/parse.js";

const ROOT = path.resolve(import.meta.dirname, "../..");
let pass = 0, fail = 0;
const ok = (c, m, saw) => {
  if (c) { pass++; console.log(`  ✓ ${m}`); }
  else { fail++; console.log(`  ✗ ${m}${saw !== undefined ? `\n      saw: ${String(saw).slice(0, 200)}` : ""}`); }
};

console.log("\n=== 1 · a telecoms transmission system is not electricity transmission ===\n");
{
  // The grid pattern matched the bare word "transmission". Telecoms has
  // transmission systems, transmission equipment and transmission networks.
  for (const t of [
    "Supply and maintenance of a fibre optic transmission system for the regional telecommunications network",
    "Microwave radio transmission equipment and transmission network upgrade",
    "Dark fibre and DWDM transmission capacity",
    "5G base station backhaul transmission works",
  ]) ok(!classify(t).includes("grid"), `not grid: "${t.slice(0, 56)}…"`, JSON.stringify(classify(t)));

  // AND THE HALF THAT MATTERS MORE. Tightening the word itself would have lost
  // these: "transmission network upgrade" is how an electricity notice reads
  // too, which is why the veto needs a telecoms marker rather than a narrower
  // pattern.
  for (const t of [
    "132kV transmission network reinforcement",
    "Electricity transmission owner licence works",
    "HVDC converter station transmission link",
    "Overhead line refurbishment and transmission tower painting",
    "National Grid transmission reinforcement scheme",
  ]) ok(classify(t).includes("grid"), `still grid: "${t.slice(0, 56)}…"`, JSON.stringify(classify(t)));

  // The case that proves the veto is narrow and not a blanket.
  const mixed = "Substation rebuild including fibre optic pilot wire and transmission protection";
  ok(isTelecoms(mixed), "a substation job mentioning fibre IS telecoms-flavoured");
  ok(PLAINLY_ELECTRICAL.test(mixed), "and is unmistakably electrical as well");
  ok(classify(mixed).includes("grid"),
     "SO IT KEEPS ITS SECTOR — the veto only applies where the grid match rested on an ambiguous word and nothing electrical is present. Pilot wire on a substation is both, and the substation decides it");
}

console.log("\n=== 2 · establishing a qualification system is not an award ===\n");
{
  // Under the Utilities Contracts Regulations 2016 a utility may run a
  // qualification system: a standing list suppliers join. Its notice says
  // "appointed" and names suppliers, and the award trigger is the heaviest in
  // the file at weight 3. Joining a list is not winning work — no scheme, no
  // site, no date, nothing to mobilise.
  for (const t of [
    "Notice of the establishment of a qualification system — appointed suppliers listed",
    "Establishment of a supplier qualification system for electrical plant, suppliers appointed to the list",
    "Opening of a dynamic purchasing system for civil engineering, contractors selected onto the list",
  ]) {
    ok(isQualificationSystem(t), `recognised as a standing list: "${t.slice(0, 50)}…"`);
    ok(!score(t).triggers.includes("award"), "  and does not fire the award trigger", JSON.stringify(score(t)));
  }

  // THE LINE THIS DRAWS. Work let THROUGH the system is still an award, and
  // that is the distinction the whole fix turns on.
  for (const t of [
    "Call-off under the dynamic purchasing system: contractor appointed to deliver the substation works",
    "Further competition under the qualification system: supplier awarded the civils package",
  ]) {
    ok(!isQualificationSystem(t), `a call-off is NOT a standing list: "${t.slice(0, 50)}…"`);
    ok(score(t).triggers.includes("award"), "  and is still an award — the thing that means somebody has work to mobilise");
  }
  ok(score("Balfour Beatty appointed as main contractor for the converter station works").triggers.includes("award"),
     "and an ordinary appointment is untouched");

  // The veto must not cost the notice its place entirely — it is still a
  // tender, and a standing list for our scope is worth seeing.
  const q = score("Establishment of a supplier qualification system for civil engineering works");
  ok(q.triggers.length > 0 && q.score > 0,
     "a qualification system still scores as a tender, because a standing list in our scope is worth joining — it is the AWARD reading that was wrong, not the notice",
     JSON.stringify(q));
}

console.log("\n=== 3 · an opportunity that has closed does not read as open ===\n");
{
  const day = 86400000, now = Date.now();
  ok(STAGE_LABEL.closed, "there is a stage for it, rather than a closed notice having to pretend to be something else", STAGE_LABEL.closed);

  ok(effectiveStage({ stage: "open", deadlineAt: now + 3 * day }, now) === "open",
     "an open notice with days left is open");
  ok(effectiveStage({ stage: "open", deadlineAt: now - 4 * day }, now) === "closed",
     "AND ONE WHOSE DATE HAS PASSED IS CLOSED — written once when the notice was read, and never looked at again until now");
  ok(effectiveStage({ stage: "open", deadlineAt: null }, now) === "open",
     "no parsed date leaves it alone: an unknown deadline is not an expired one, and guessing would hide live work");
  ok(effectiveStage({ stage: "confirmed", deadlineAt: now - 9 * day }, now) === "confirmed",
     "and an awarded notice is not re-staged by an old date — it already happened");

  // NEVER WRITTEN BACK.
  const row = Object.freeze({ stage: "open", deadlineAt: now - day });
  ok(effectiveStage(row, now) === "closed" && row.stage === "open",
     "the stored stage is not edited — it is what the notice said when it was read, and that record stands for the same reason an outbox log is never rewritten");
  ok(hasExpired(row, now), "hasExpired says so separately, so a reader can be told WHY it moved");

  // WHY NO TEST CAUGHT THIS. The sweep refuses an already-expired notice, so
  // every row it admits was open on arrival. The fault only appears with the
  // passage of time, which no single sweep has.
  const sweepSrc = fs.readFileSync(path.join(ROOT, "backend/lib/signals/index.js"), "utf8");
  ok(/where === "open" && deadline && deadline\.at < Date\.now\(\)/.test(sweepSrc),
     "the sweep still refuses a notice that was ALREADY expired when first read — which is why this was invisible: nothing admitted was ever stale on arrival");

  // And the reader ages both the list and the tab.
  const route = fs.readFileSync(path.join(ROOT, "backend/routes/signals.js"), "utf8");
  ok(/\.map\(shown\)[\s\S]{0,120}stageWanted \|\| s\.stage === stageWanted/.test(route),
     "the stage filter reads the derived stage, so the open tab stops listing closed work");
  ok(/stageCounts[\s\S]{0,200}effectiveStage\(s, now\)/.test(route),
     "AND SO DO THE COUNTS — a list that ages while its tab does not is the same bug in a different hat: told eleven open, shown four");
}

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
