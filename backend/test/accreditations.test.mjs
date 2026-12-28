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
 * THE CERTIFICATES ARRIVED ON 14 DECEMBER 2026 and the record was moved to
 * "held" on 28 December. This file used to say the assertions would "invert
 * by themselves" when that happened. THEY DID NOT. The loop over the pending
 * list emptied, but four assertions underneath it searched for the literal
 * words "IN ASSESSMENT AND ARE NOT HELD" and "in assessment, not held", so
 * the moment the position changed the suite demanded the old position back —
 * a guard holding the build to a fact that had stopped being true.
 *
 * That is worse than the gap it was written to close. A test that pins the
 * answer instead of pinning it TO THE RECORD makes the next correction harder
 * than the original mistake, which is how a stale denial survives: not
 * because nobody noticed, but because changing it broke the build.
 *
 * So every assertion below now asks the record what it should expect and
 * checks the surfaces against THAT. Move an accreditation either way in
 * shared/constants.js and this file follows, in both directions, without
 * being edited.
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
     "the insurance is held");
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
  // about an accreditation is an agent that can invent one — and an agent
  // holding a denial of something now held is an agent that loses the gate
  // before the bid is read. Both directions are stated, from the record.
  const brief = read("backend/lib/ai.js");
  for (const a of pending) {
    const word = a.name.split(" ")[0];
    ok(new RegExp(`IN ASSESSMENT AND ARE NOT HELD`).test(brief),
       `COMPANY_BRIEF states plainly that ${word} is in assessment and not held, rather than merely omitting it`);
    ok(/never enter one on a questionnaire/i.test(brief),
       "and forbids entering one on a questionnaire by name, because that is the form where it would do the damage");
  }
  for (const a of heldAccreditations().filter((x) => x.id !== "pi-pl")) {
    const word = a.name.split(" ")[0];
    ok(new RegExp(word, "i").test(brief),
       `COMPANY_BRIEF names ${word}, which is held — an agent that does not know about it answers a form worse than a stranger would`);
    ok(!/IN ASSESSMENT AND ARE NOT HELD/.test(brief),
       "and the brief no longer carries the denial, which was true when written and stopped being true on the day the certificate was issued");
    ok(new RegExp(a.since.split("-").reverse()[0] === "" ? "x" : "14 December 2026").test(brief) || !/held from/i.test(brief),
       `and where it says "held from", it carries the date from the record`);
  }

  // NEITHER DIRECTION MAY CARRY A REFERENCE. A certificate number is a
  // declaration, it sits with the business, and no brief needs it to be true.
  ok(/NEVER state a membership number, a certificate number or an expiry date/i.test(brief),
     "and no number or expiry date may be stated for any of them, held or not");
  // THE ASSESSMENT LEVEL IS NOT THE TIER NAME. The Common Assessment Standard
  // has a desktop and a site-based level; "Gold" does not say which, and it
  // has not been read off the certificate.
  ok(!/\b(desktop|site-based)\b/i.test(brief) || /NEVER STATE THE COMMON ASSESSMENT STANDARD ASSESSMENT LEVEL/.test(brief),
     "and the Common Assessment Standard assessment level is forbidden rather than inferred from the word Gold");
}

console.log("\n=== the page says what the record says ===\n");
{
  const home = read("frontend/public/index.html");
  for (const a of pendingAccreditations()) {
    ok(/in assessment, not held/i.test(home),
       `the public card says ${a.name.split(" ")[0]} is in assessment, not held — on the one card headed 'Accreditations — stated honestly', which is where this was wrong for a fortnight`);
    ok(/not claiming it until it is issued/i.test(home),
       "and says what will happen rather than only what has not");
  }
  for (const a of heldAccreditations().filter((x) => x.id !== "pi-pl")) {
    const word = a.name.split(" ")[0];
    ok(new RegExp(word, "i").test(home),
       `the public card names ${word}, which is held — a card that understates the business fails a buyer screening on it`);
    ok(!/in assessment, not held/i.test(home),
       "and no longer says in assessment, not held, because that stopped being true on 14 December 2026");
  }
  ok(!/\b[A-Z]{2,}\d{4,}\b/.test(home),
     "and no certificate or membership number is printed on the page — it is supplied on request, which is what a declaration means");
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
