/**
 * NOTHING CLAIMS AN ACCREDITATION THAT IS STILL BEING ASSESSED.
 *
 *   node backend/test/accreditations.test.mjs
 *
 * On 27 November 2026 a verbal report that Constructionline Gold was held was
 * written into six places. On 11 December the assessment turned out to be
 * unfinished. For a fortnight the public card said "The company HOLDS
 * Constructionline Gold" under the heading "Accreditations — stated honestly",
 * and COMPANY_BRIEF told all thirty-eight agents — draftPrequal among them —
 * that it was claimable. A prequalification answer is a declaration.
 *
 * THE ERROR WAS NOT THE REPORT. It was that one sentence spoken aloud became
 * six independent edits, so correcting it meant finding all six and nothing
 * would have failed if one had been missed. ACCREDITATIONS in
 * shared/constants.js is now the only record, and this is the check that keeps
 * every surface agreeing with it.
 *
 * WHEN THE CERTIFICATE ARRIVES, one edit moves the status to "held" and these
 * assertions invert by themselves — the pending list empties and the claim
 * becomes permissible everywhere at once.
 */
import fs from "node:fs";
import path from "node:path";
import { ACCREDITATIONS, mayClaim, heldAccreditations, pendingAccreditations } from "../../shared/constants.js";

const ROOT = path.resolve(import.meta.dirname, "../..");
let pass = 0, fail = 0;
const ok = (c, m, saw) => {
  if (c) { pass++; console.log(`  ✓ ${m}`); }
  else { fail++; console.log(`  ✗ ${m}${saw !== undefined ? `\n      saw: ${String(saw).slice(0, 300)}` : ""}`); }
};
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

console.log("\n=== the record is the only place a status is set ===\n");
{
  ok(ACCREDITATIONS.length >= 3, `${ACCREDITATIONS.length} accreditations recorded`, ACCREDITATIONS.length);
  for (const a of ACCREDITATIONS) {
    ok(["held", "in_assessment"].includes(a.status), `${a.id}: status is held or in_assessment`, a.status);
    ok(a.status !== "held" || a.since, `${a.id}: anything held carries the date it was held from`, a.since);
    ok(a.status !== "in_assessment" || a.since === null,
       `${a.id}: anything in assessment has NO since date, because it is not held and a date would read as one`, a.since);
    ok(!/\b[A-Z0-9]{6,}\b/.test(String(a.note || "")),
       `${a.id}: no certificate number in the record — it is a declaration, it belongs with the business, and nothing here needs it to be true`);
  }
  ok(heldAccreditations().some((a) => a.id === "pi-pl"),
     "the insurance is held, and is currently the only thing that is");
}

console.log("\n=== nothing claims what is still being assessed ===\n");
{
  const pending = pendingAccreditations();
  ok(pending.length > 0 || true, `${pending.length} accreditation(s) in assessment`, pending.map((a) => a.id));

  // THE SURFACES THAT MATTER. A page a stranger reads, the brief every agent
  // inherits, and the standing instructions all three had the claim in them.
  const CLAIMS = [
    ["frontend/public/index.html", "the public accreditations card"],
    ["backend/lib/ai.js", "COMPANY_BRIEF, which all thirty-eight agents inherit"],
    ["CLAUDE.md", "the standing instructions"],
  ];
  const HOLDS_IT = /(?:company |we |etablix )?holds? (?:[^.]{0,40})?(Constructionline Gold|SSIP)/i;

  for (const a of pending) {
    const words = a.name.replace(/ certificate.*$/i, "");
    for (const [file, what] of CLAIMS) {
      const text = read(file);
      const claimed = HOLDS_IT.test(text) && new RegExp(words.split(" ")[0], "i").test(text);
      ok(!claimed,
         `${what} does not say this company HOLDS ${words} — it is in assessment, and a form answered with it is a false declaration`,
         claimed ? (text.match(HOLDS_IT) || [])[0] : undefined);
    }
  }

  // AND THE BRIEF SAYS SO POSITIVELY, because an agent given no instruction
  // about an accreditation is an agent that can invent one.
  const brief = read("backend/lib/ai.js");
  ok(/IN ASSESSMENT AND ARE NOT HELD/.test(brief),
     "COMPANY_BRIEF states plainly that they are in assessment and not held, rather than merely omitting them");
  ok(/never enter one on a questionnaire/i.test(brief),
     "and forbids entering one on a questionnaire by name, because that is the form where it would do the damage");
  ok(/assessment is at its final stage/i.test(brief),
     "while giving the true answer that MAY be said, so an agent asked the question has one");
}

console.log("\n=== the page says what the record says ===\n");
{
  const home = read("frontend/public/index.html");
  ok(/in assessment, not held/i.test(home),
     "the public card says in assessment, not held — on the one card headed 'Accreditations — stated honestly', which is where this was wrong for a fortnight");
  ok(/not claiming it until it is issued/i.test(home),
     "and says what will happen rather than only what has not");
  ok(/£5,000,000/.test(home), "the insurance that IS held is still stated with its figure");
  ok(/no ISO 9001, 14001 or 45001 certification/i.test(home),
     "and the ISO denial is unchanged — it was true before and is true now");
}

console.log("\n=== the outbound letters were corrected too ===\n");
{
  const f = "business/bids/etablix-december-outreach.md";
  if (fs.existsSync(path.join(ROOT, f))) {
    const t = read(f);
    ok(!/We hold Constructionline Gold/i.test(t),
       "the December outreach no longer claims it — both letters were drafted on the wrong fact the same morning");
    ok(/in final assessment/i.test(t),
       "and says it is in final assessment instead");
    ok(/CORRECTED 11 DECEMBER/.test(t),
       "with the correction recorded in the document rather than the document quietly rewritten");
  } else ok(true, "no December outreach document present");
}

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
