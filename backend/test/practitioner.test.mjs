/**
 * EVERY AGENT WRITES AS A SENIOR CONSTRUCTION PROFESSIONAL.
 *
 *   node backend/test/practitioner.test.mjs
 *
 * WHY THIS IS A TEST AND NOT A PREFERENCE. "Act like an experienced
 * professional" is the kind of instruction that is agreed with by everybody,
 * written down once, and then absent from the next agent somebody adds —
 * because the next agent is written by copying a different one, and whichever
 * one was copied is now the standard.
 *
 * So the standard lives in COMPANY_BRIEF, which every agent and every engine
 * brief is built from, and this test asserts it reaches all of them. A new
 * agent that does not inherit it fails the build, which is the only version of
 * "every part of the platform" that stays true six months from now.
 *
 * AND WHY THE SPECIFIC CLAUSES ARE PINNED TOO. A standard can be present and
 * hollowed out. "Be professional and specific" would satisfy a test that only
 * looked for the heading, and it would change nothing about what the model
 * writes. What makes a senior practitioner's document different from a
 * capable generalist's is a short list of habits — naming the clause rather
 * than the idea of it, carrying the basis with every quantity, getting the
 * statutory duty-holder right, consequences in days and money rather than
 * adjectives. Each of those is checked, because each is the thing that would
 * be softened first.
 */
import { AGENT_BRIEFS } from "../lib/ai.js";
import { heldAccreditations, pendingAccreditations, TEMPORARY_WORKS } from "../../shared/constants.js";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

let pass = 0, fail = 0;
const ok = (c, m, saw) => {
  if (c) { pass++; console.log(`  ✓ ${m}`); }
  else { fail++; console.log(`  ✗ ${m}${saw !== undefined ? `\n      saw: ${JSON.stringify(saw).slice(0, 300)}` : ""}`); }
};

const ids = Object.keys(AGENT_BRIEFS);
const systemOf = (id) => String(AGENT_BRIEFS[id]?.system || "");

console.log("\n=== the standard reaches every agent ===\n");

// Guards the test itself: if AGENT_BRIEFS were ever empty or stopped being
// exported, every assertion below would pass over nothing at all.
ok(ids.length >= 25, `there are ${ids.length} agent briefs to check, not a handful`, ids.length);

{
  const missing = ids.filter((id) => !/chartered construction professional/.test(systemOf(id)));
  ok(missing.length === 0,
     "EVERY BRIEF CARRIES THE PRACTITIONER STANDARD — a new agent that does not inherit it fails here rather than shipping",
     missing);
}
{
  // The engine briefs are generated from the registry rather than written out,
  // so they are the ones most likely to drift away from a hand-edited rule.
  const engines = ids.filter((id) => /machine/.test(Object.keys(AGENT_BRIEFS[id] || {}).join(",")));
  ok(engines.length >= 10, `${engines.length} generated engine briefs exist`, engines.length);
  const missing = engines.filter((id) => !/chartered construction professional/.test(systemOf(id)));
  ok(missing.length === 0, "and the GENERATED briefs carry it too, not only the hand-written ones", missing);
}

console.log("\n=== and it is not hollowed out ===\n");
//
// Each of these is a habit that separates a senior practitioner's document
// from a competent generalist's, and each is the thing that would be softened
// first if the standard were ever trimmed to fit.
const CLAUSES = [
  ["the clause, not the idea of it", /NAME THINGS AS THE INDUSTRY NAMES THEM/],
  ["a named form of contract to anchor it", /NEC4 ECC Option A/],
  ["every quantity carries its unit and its basis", /UNIT AND ITS BASIS/],
  ["the basis is what lets somebody disagree with the number", /disagree with the number/],
  ["the statutory duty-holder, named correctly", /NAME THE DUTY-HOLDER CORRECTLY/],
  ["including when the duty is not ours", /construction phase plan is the Principal Contractor/],
  ["consequences in days, money, a lost right or a failed inspection", /DAYS, MONEY, A LOST RIGHT OR A FAILED INSPECTION/],
  ["and not in adjectives", /Not adjectives/],
  ["the assumption stated, and what moves if it is wrong", /STATE THE ASSUMPTION/],
  ["real lead times and statutory durations respected", /REAL LEAD TIMES AND STATUTORY DURATIONS/],
  ["a named owner and a date on every recommendation", /NAMED OWNER AND A DATE/],
  ["what must be acted on first, first", /ACTED ON FIRST, FIRST/],
  ["and the authority that comes from declining to opine", /OUTSIDE YOUR COMPETENCE/],
];
for (const [what, re] of CLAUSES) {
  const missing = ids.filter((id) => !re.test(systemOf(id)));
  ok(missing.length === 0, what, missing.slice(0, 4));
}

console.log("\n=== no generic information, and every agent is held to it ===\n");
//
// These six tests were written for the diagnostic report and they were good.
// They were also appended on ONE line, for the ten pipeline agents only, so
// the other twenty — estimating, commercial, programme, notice and obligation
// among them, which write the most consequential documents in the platform —
// were held to no such rule. The standard now sits inside COMPANY_BRIEF and
// this section is why it cannot quietly go back to reaching a subset.
const GENERIC = [
  ["every factual statement names its source", /1\. SOURCE/],
  ["specificity, as a numbered test and not an aspiration", /2\. SPECIFICITY/],
  ["A STATEMENT TRUE ON ANOTHER PROJECT IS A TEXTBOOK LINE, NOT A FINDING", /would still be true on a different\s+project is not a finding/],
  ["consequence in days, pounds, cubic metres, kVA, beds, people or a named consent", /3\. CONSEQUENCE/],
  ["the working shown, so their engineer can check it rather than take it on trust", /4\. WORKING SHOWN/],
  ["what would change the answer, named", /5\. WHAT WOULD CHANGE IT/],
  ["honesty about what the inputs do not support", /6\. HONESTY/],
  ["\"industry best practice suggests\" forbidden by name", /industry best practice suggests/],
  ["a risk whose mitigation is \"monitor\" forbidden by name", /mitigation is "monitor"/],
  ["\"it is recommended that a review be undertaken\" forbidden by name", /a review be undertaken/],
  ["restating an input back as though it were a finding, forbidden", /restating an input back/],
  ["and it is stated to apply to every deliverable, not only a report", /appl(y|ies) word for word to every deliverable/],
];
for (const [what, re] of GENERIC) {
  const missing = ids.filter((id) => !re.test(systemOf(id)));
  ok(missing.length === 0, what, missing.slice(0, 4));
}
{
  // The specific regression this guards. Ten agents had it; twenty did not.
  const engineIds = ids.filter((id) => AGENT_BRIEFS[id] && typeof AGENT_BRIEFS[id].machine === "function");
  const missing = engineIds.filter((id) => !/2\. SPECIFICITY/.test(systemOf(id)));
  ok(engineIds.length >= 10 && missing.length === 0,
     `all ${engineIds.length} deterministic-engine agents are held to it too — these were the ones it never reached`,
     missing);
}
{
  // And it must not be sent twice. It is long, it costs tokens on every pass,
  // and a brief that repeats itself is a brief somebody will later trim in the
  // wrong place.
  const doubled = ids.filter((id) => (systemOf(id).match(/2\. SPECIFICITY/g) || []).length > 1);
  ok(doubled.length === 0, "and sent once, not twice, now that it is no longer appended per-path", doubled);
}

console.log("\n=== the standard does not contradict what already binds ===\n");
//
// A professional register is the one place a well-meant instruction could
// quietly undo a hard limit: a brief that says "write with authority" against
// one that says "you have no authority to commit" is a brief that will be
// resolved by the model, not by us.
{
  const missing = ids.filter((id) => !/no authority to approve/.test(systemOf(id)));
  ok(missing.length === 0, "every brief still says the agent has no authority to approve or commit", missing);
}
{
  const missing = ids.filter((id) => !/Never invent facts/.test(systemOf(id)));
  ok(missing.length === 0, "and still forbids inventing a fact — seniority is not licence to fill a gap", missing);
}
{
  const bad = ids.filter((id) => /\bact confident|sound authoritative|write with authority\b/i.test(systemOf(id)));
  ok(bad.length === 0,
     "AND NOTHING TELLS AN AGENT TO SOUND AUTHORITATIVE — the standard is a list of habits, not a register to perform, because performing it over a missing fact is how a confident document rests on nothing",
     bad);
}
{
  // The CDM limit is the one a professional register is most likely to erode:
  // the more experienced the voice, the more natural it reads to claim the
  // appointment. The duty-holder clause names the PC's duty as the PC's.
  const missing = ids.filter((id) => !/never described as main contractor/.test(systemOf(id)));
  ok(missing.length === 0, "and the CDM and main-contractor limits are untouched by it", missing);
}

console.log("\n=== and no model call escapes the brief ===\n");
//
// AGENT_BRIEFS is thirty of the platform's AI paths and it is not all of them.
// draftPrequal, draftApproach and draftScope call the model directly,
// outside the agent registry, and draftApproach writes a FIRST APPROACH that a
// prospect reads — the single most customer-facing thing here. All three carry
// COMPANY_BRIEF today. This asserts they still do, and that a fourth cannot be
// added without somebody deciding it either carries the brief or is exempt.
//
// Source-level on purpose. The functions take their system prompt as an
// argument, so no runtime check can see what they were given; only the text of
// the file can.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const src = readFileSync(path.join(root, "backend/lib/ai.js"), "utf8");

{
  // Every call that actually sends a prompt to the provider.
  const calls = src.split("\n")
    .map((line, i) => ({ line: line.trim(), n: i + 1 }))
    .filter((x) => /client\(\)\.(beta\.)?messages\.(stream|create)/.test(x.line));
  ok(calls.length === 3,
     `three provider call sites in ai.js (${calls.length}) — a new one must be accounted for below rather than appear silently`,
     calls.map((c) => `${c.n}: ${c.line.slice(0, 60)}`));
}
{
  // The three direct drafters, each by name, each required to build its system
  // prompt from COMPANY_BRIEF.
  for (const fn of ["draftPrequal", "draftApproach", "draftScope"]) {
    const at = src.indexOf(`export async function ${fn}`);
    ok(at > 0, `${fn} exists`, at);
    if (at < 0) continue;
    const body = src.slice(at, at + 4000);
    ok(/system: `\$\{COMPANY_BRIEF\}/.test(body),
       `${fn} builds its system prompt from COMPANY_BRIEF, so it is held to the same standard as the thirty agents`,
       body.slice(0, 120));
  }
}
{
  // testProvider is the one exemption and it is correct. It sends "Reply with
  // exactly: ETABLIX AI online" with no system prompt, to prove a key works.
  // Holding a connectivity ping to a writing standard would be absurd; what
  // matters is that it stays a ping.
  const at = src.indexOf("export async function testProvider");
  const body = src.slice(at, at + 700);
  ok(at > 0 && !/system:/.test(body),
     "testProvider is exempt and stays exempt — a connectivity ping with no system prompt, and no deliverable",
     body.slice(0, 100));
  ok(/ETABLIX AI online/.test(body), "and still only asks the provider to say it is there", body.slice(0, 160));
}
{
  // The fourth provider call lives in diagnostic.js, which runs the pipeline
  // for ten of the agents. It takes `system` as an argument, and ai.js passes
  // brief.system — so the brief reaches it. What matters is that diagnostic.js
  // never builds a system prompt of its own, because one built there would
  // bypass COMPANY_BRIEF for exactly the ten agents that produce the longest
  // documents.
  const diag = readFileSync(path.join(root, "backend/lib/diagnostic.js"), "utf8");
  const calls = diag.split("\n").filter((l) => /anthropic\.messages\.(stream|create)/.test(l));
  ok(calls.length === 1, `one provider call in diagnostic.js (${calls.length})`, calls);
  ok(!/system:\s*`/.test(diag),
     "and diagnostic.js builds no system prompt of its own — it is handed one, so the brief cannot be bypassed on the pipeline path",
     (diag.match(/system:[^\n]{0,60}/g) || []).slice(0, 3));
}
{
  // The deterministic kernel is the other half of "everything". It must not
  // acquire a prompt: the whole L7 bid lifecycle is gates, engines and
  // reconciliations, and its LLM port exists so the core never knows which
  // SDK is underneath. A prompt appearing in an adapter would be an adapter
  // deciding what an answer is about.
  const adapter = readFileSync(path.join(root, "backend/lib/l7/adapters/llm.js"), "utf8");
  ok(/PROMPT CONSTRUCTION IS NOT AN ADAPTER CONCERN/.test(adapter),
     "the L7 llm adapter still declares that it constructs no prompts");
  ok(!/COMPANY_BRIEF|You are an?\b/.test(adapter),
     "and carries none — so there is no second, unheld writing path through the tender kernel");
}
{
  /**
   * AND THE AUDIT TABLE IN CLAUDE.md IS COMPARED TO THE REGISTRY.
   *
   * That section claims to be an audit and claims that an audit only stays
   * true if adding a path fails the build. It said sixteen generated engine
   * briefs and thirty agents while the registry held twenty and thirty-four,
   * and nothing failed — so the one claim it made about itself was the one
   * thing in it that was wrong.
   *
   * The numbers are read out of the document and compared to the real count.
   * Adding an engine without correcting the table now fails here, which is
   * the only arrangement under which a number in a document means anything.
   */
  const claude = readFileSync(path.join(root, "CLAUDE.md"), "utf8");
  const ids = Object.keys(AGENT_BRIEFS);
  const generated = ids.filter((id) => typeof AGENT_BRIEFS[id]?.machine === "function");
  const handWritten = ids.length - generated.length;

  const handRow = /\|\s*Hand-written agent briefs\s*\|\s*(\d+)\s*\|/.exec(claude);
  const genRow = /\|\s*Generated engine briefs, from the engine registry\s*\|\s*(\d+)\s*\|/.exec(claude);
  ok(Boolean(handRow) && Boolean(genRow), "both audit rows are still in CLAUDE.md to be checked", { handRow: Boolean(handRow), genRow: Boolean(genRow) });
  ok(handRow && Number(handRow[1]) === handWritten,
     `CLAUDE.md's count of hand-written briefs matches the registry (${handRow?.[1]} claimed, ${handWritten} real)`,
     { claimed: handRow?.[1], real: handWritten });
  ok(genRow && Number(genRow[1]) === generated.length,
     `AND ITS COUNT OF GENERATED ENGINE BRIEFS MATCHES (${genRow?.[1]} claimed, ${generated.length} real) — a number in a document that nothing compares against the code is a number that is wrong and does not know it`,
     { claimed: genRow?.[1], real: generated.length });
  const words = { 30: "thirty", 34: "thirty-four", 38: "thirty-eight", 42: "forty-two" };
  ok(claude.includes(`all ${words[ids.length] ?? ids.length} inherit it`),
     `and the prose says all ${words[ids.length] ?? ids.length} inherit the brief, which is ${ids.length}`,
     ids.length);
}
{
  // THE FIFTH PATH THAT ALMOST BECAME A FIFTH CALL SITE.
  //
  // The Trend Intelligence inference gateway chooses between a host AI route,
  // a deployment-supplied route and deterministic templates. The obvious
  // implementation makes the provider call there, and that would be a second
  // writing path with no brief on it. It is a ROUTER AND A VALIDATOR instead:
  // the caller supplies the attempt, the gateway bounds the request and
  // refuses a non-conforming output. So the audit's count of four provider
  // calls stays true, and this asserts it rather than trusting the comment.
  const dir = path.join(root, "backend/lib/trendintel");
  const files = readdirSync(dir).filter((f) => f.endsWith(".js"));
  ok(files.length >= 9, `${files.length} Trend Intelligence modules present`, files);
  const callers = [];
  const prompters = [];
  for (const f of files) {
    const text = readFileSync(path.join(dir, f), "utf8");
    text.split("\n").forEach((line, n) => {
      if (/^\s*(\*|\/\/)/.test(line)) return;
      if (/messages\.(stream|create)|anthropic|openai|fetch\s*\(/i.test(line)) callers.push(`${f}:${n + 1}`);
      if (/\bsystem:\s*[`"']|COMPANY_BRIEF|You are an?\s/.test(line)) prompters.push(`${f}:${n + 1}`);
    });
  }
  ok(callers.length === 0,
     "NO MODULE IN backend/lib/trendintel MAKES A PROVIDER CALL OR AN OUTBOUND REQUEST — the inference gateway routes and validates, and the four provider call sites asserted above are still the whole set",
     callers);
  ok(prompters.length === 0,
     "and none of them constructs a system prompt, so there is no second unheld writing path through the signal engine either",
     prompters);
  const gateway = readFileSync(path.join(dir, "inference.js"), "utf8");
  ok(/CONSTRUCTS NO PROMPTS AND MAKES NO PROVIDER CALL/.test(gateway),
     "the gateway declares the rule at the top of the file, where the next person to add a call will read it");
}

console.log("\n=== what may be claimed reaches all thirty-eight, not one drafter ===\n");
//
// CONSTRUCTIONLINE GOLD WAS ISSUED ON 14 DECEMBER 2026 AND IT CARRIES SSIP.
//
// This heading said 27 November for a month. That was the date of a verbal
// report, the report was premature, the assertions below were corrected on
// 11 December and this comment was not — so the file stated a wrong date
// while enforcing the right rule. Fixed on 28 December, with the real one.
//
// Until then the only accreditation statement anywhere in ai.js was a line in
// the draftApproach brief saying none was held. "SSIP" appeared ONCE in the
// whole file. So the denial was both false and narrow: draftPrequal — the
// agent that answers prequalification questionnaires, where an accreditation
// field is a declaration — had no guidance at all, and an agent with no
// guidance about a certificate is an agent that can invent one.
//
// This is the same failure this whole file exists to catch, in a second form:
// a rule everybody agrees with, appended on a path only some agents take.
{
  // COMPANY_BRIEF is not exported, so read it out of the source the same way
  // approach-brief.test reads the drafter briefs.
  const start = src.indexOf("const COMPANY_BRIEF");
  const brief = src.slice(start, src.indexOf("`;", start));
  /*
   * THESE THREE HAVE NOW BEEN WRONG IN BOTH DIRECTIONS, AND THAT IS THE POINT.
   *
   * Written on 27 November from a verbal report, they asserted Gold was HELD.
   * The assessment was not finished, so for a fortnight the test PROVED the
   * brief carried a claim the company could not make. Corrected on
   * 11 December to assert the denial instead — and the certificates were
   * issued three days later, so for a fortnight the test proved the brief
   * carried a denial of something held, and the correction could not be made
   * without the build going red.
   *
   * A test that pins the ANSWER is wrong half the time by construction. These
   * now ask shared/constants.js what the position is and check the brief
   * against that, so the next change is one edit to the record and neither
   * this file nor accreditations.test.mjs has to be touched.
   */
  const claimable = heldAccreditations().filter((a) => a.id !== "pi-pl");
  for (const a of pendingAccreditations()) {
    ok(/IN ASSESSMENT AND ARE NOT HELD/.test(brief),
       `COMPANY_BRIEF states that ${a.name.split(" ")[0]} is in assessment and NOT held, so all thirty-eight inherit the true position at once`);
    ok(/never enter one on a questionnaire/i.test(brief),
       "and forbids entering it on a questionnaire by name — a prequalification answer is a declaration, and that is the form where it would do the damage");
  }
  for (const a of claimable) {
    ok(new RegExp(a.name.split(" ")[0], "i").test(brief),
       `COMPANY_BRIEF names ${a.name.split(" ")[0]}, which is held — an agent that does not know about an accreditation answers the form worse than a stranger would`);
  }
  ok(claimable.length === 0 || !/IN ASSESSMENT AND ARE NOT HELD/.test(brief),
     "and once something is held the brief no longer denies it: a stale denial does not embarrass anybody, it loses the gate before the bid is read");
  ok(/Never claim PAS 91 itself/.test(brief) && /withdrawn in April 2023/.test(brief),
     "PAS 91 is forbidden by name with its withdrawal date — Constructionline's own Gold page markets against PAS 91, so the words are in front of whoever writes next");
  ok(!/desktop-assessment|desktop-audit/i.test(brief),
     "and the CAS assessment level is NOT claimed: the standard has a desktop and a site-based level, the operator's Gold page states neither, and a level inferred from a tier name is a guess inside a declaration");
  ok(/NO ISO 9001, 14001 or 45001 certification/.test(brief),
     "and what is still not held, by number rather than as a vague absence");
  ok(/never offered as an ISO equivalent/.test(brief),
     "the one overclaim Gold makes available is refused in the brief rather than left to each agent's judgement");
  ok(/certifies to no ISO standard/.test(brief),
     "with the reason, so an agent asked to justify it has the answer rather than a rule");
  ok(/NEVER state a membership number, a certificate number or an expiry date/.test(brief),
     "no agent may state a reference: a questionnaire answer is a declaration and an invented reference is a false one");
  ok(/reference supplied on request/.test(brief),
     "and it gives the words to write instead, because a rule with no replacement gets broken by the next agent that needs the field filled");
  ok(/£5,000,000 each, in force/.test(brief),
     "the cover actually held is stated with its figure — the most useful fact this company has, and a brief that denies it forbids it");
  ok(/Employers' Liability \(Compulsory Insurance\) Act 1969/.test(brief),
     "the employers' liability exemption stays written out, by the Act that gives it");

  // The old denial must not survive anywhere in the file.
  ok(!/no SSIP registration/.test(src),
     "and the sentence 'no SSIP registration' is gone from ai.js entirely — a stale denial of something now held loses the gate before the bid is read");
}

console.log("\n=== temporary works is named by its standard, and claimed by nobody ===\n");
//
// TWO DIFFERENT RULES, DELIBERATELY IN TWO DIFFERENT PLACES.
//
// THE POSITION reaches all thirty-eight through COMPANY_BRIEF, because any
// agent at all can write "our Temporary Works Co-ordinator" into a draft and
// that sentence on a prequalification questionnaire is a false declaration —
// the same failure as claiming an accreditation before it was issued, in a
// new subject. No Designated Individual and no TWC is appointed in ETABLIX.
//
// THE TECHNICAL REQUIREMENT reaches only the briefs that write or audit one.
// COMPANY_BRIEF is near 1,500 words and the recorded failure is a provider
// declining every call at two thousand; a design-check-category table sent to
// an agent drafting a payment notice spends that headroom on nothing.
//
// THE LIST IS NAMED HERE WITH ITS REASON, which is the only thing that stops
// the STANDARD failure repeating: a rule everybody agrees with, appended on a
// path only some agents take, then absent from the next agent somebody adds,
// because the next agent is written by copying another one.
{
  const SPECIFIES_TEMPORARY_WORKS = {
    "site-requirements": "writes the site management requirements package — compound platform, hardstandings, hoarding",
    "village-requirements": "specifies accommodation, including foundations to stacked and multi-storey modular",
    "tender-pack": "issues the tender documents a supplier prices and is bound by",
    procurement: "compares bids, and an excluded temporary works design is how one bid is cheaper",
    "mobilisation-review": "reviews readiness to mobilise, and the register is a mobilisation gate",
    design: "the interface register — designer, checker, co-ordinator and permit are four interfaces",
    temporaryworks: "the ET-TW engine's own report",
  };

  for (const [id, why] of Object.entries(SPECIFIES_TEMPORARY_WORKS)) {
    const brief = AGENT_BRIEFS[id]?.system || "";
    ok(/BS 5975-1:2024/.test(brief),
       `${id} cites BS 5975-1:2024 by number — ${why}`);
    ok(/check category|design check category/i.test(brief),
       `${id} requires a design check category rather than "a competent person"`);
  }

  // AND IT IS NOT EVERYWHERE, which is the half that is easy to lose. If this
  // starts passing for all thirty-eight somebody has moved the block into
  // COMPANY_BRIEF, and the size failure above is waiting.
  // WHAT IS MEASURED CHANGED, AND THE OLD MEASURE WAS THE WRONG ONE.
  //
  // This counted briefs citing "BS 5975-1:2024" and expected exactly seven.
  // From 31 December the standard's number reaches all thirty-eight, because
  // the POSITION sentence names it — and naming the standard once is cheap
  // and right. What must stay with the seven is the DESIGN CHECK CATEGORY
  // table, which is the part that costs tokens on an agent drafting a payment
  // notice. So the count is on the categories, not on the number.
  // "categories" plural in the engine registry's standard field, singular in
  // the TEMPORARY_WORKS block. Matching the stem catches both rather than
  // reporting six of seven and sending somebody to look for a missing brief.
  const detailed = Object.values(AGENT_BRIEFS).filter((b) => /design check categor/i.test(b.system || ""));
  ok(detailed.length === Object.keys(SPECIFIES_TEMPORARY_WORKS).length,
     `exactly the ${Object.keys(SPECIFIES_TEMPORARY_WORKS).length} named briefs carry the design check categories, not all ${Object.keys(AGENT_BRIEFS).length} — adding one means naming it above with its reason`,
     detailed.length);
  const naming = Object.values(AGENT_BRIEFS).filter((b) => /BS 5975-1:2024/.test(b.system || ""));
  ok(naming.length === Object.keys(AGENT_BRIEFS).length,
     "while every brief names the standard, because any agent can be asked which one governs and a guess is worse than a citation",
     naming.length);

  // THE SUPPLIER ENQUIRY SCOPE IS NOT IN AGENT_BRIEFS and is the document a
  // subcontractor actually prices against, so it is checked at source.
  const scope = src.slice(src.indexOf("export async function draftScope"));
  ok(/\$\{TEMPORARY_WORKS\}/.test(scope.slice(0, 4000)),
     "draftScope carries it too — the scope of works is what a supplier prices, and a temporary works item missing from it is a variation");

  // THE POSITION, ON ALL THIRTY-EIGHT.
  /*
   * DERIVED FROM THE RECORD, IN BOTH DIRECTIONS — the accreditation lesson,
   * applied before it had to be learned a third time.
   *
   * This asserted the literal words "NO DESIGNATED INDIVIDUAL AND NO
   * TEMPORARY WORKS CO-ORDINATOR IS APPOINTED" on all thirty-eight. The
   * director signed the procedure on 31 December, which made that sentence
   * false — and a test pinning it would have refused the correction, exactly
   * as accreditations.test.mjs and this file did when Constructionline Gold
   * was issued.
   *
   * TEMPORARY_WORKS in shared/constants.js is the one place the position is
   * set. Both branches are checked, so flipping it either way is one edit
   * there and nothing here.
   */
  const inForce = TEMPORARY_WORKS.procedure.inForce;
  const diAppointed = TEMPORARY_WORKS.designatedIndividual.appointed;
  const twcAppointed = TEMPORARY_WORKS.coordinator.appointed;
  for (const [id, b] of Object.entries(AGENT_BRIEFS)) {
    const brief = b.system || "";
    if (inForce && diAppointed) {
      ok(/A TEMPORARY WORKS PROCEDURE TO .* IS IN FORCE/.test(brief)
         && new RegExp(TEMPORARY_WORKS.designatedIndividual.holder).test(brief),
         `${id} is told the procedure is in force and who the Designated Individual is, so it can answer a questionnaire truthfully`);
      ok(!/NO DESIGNATED INDIVIDUAL/.test(brief),
         `${id} no longer denies a Designated Individual that exists — a stale denial loses the gate before the bid is read`);
    } else {
      ok(/NO TEMPORARY WORKS PROCEDURE IS IN FORCE AND NO DESIGNATED INDIVIDUAL IS APPOINTED/.test(brief),
         `${id} is told no procedure is in force and no DI is appointed, so it cannot declare one on a form`);
    }
    if (!twcAppointed) {
      ok(/NO TEMPORARY WORKS CO-ORDINATOR AND NO TEMPORARY WORKS SUPERVISOR IS APPOINTED/.test(brief),
         `${id} is still told no Temporary Works Co-ordinator is appointed — a procedure in force is not a co-ordinator`);
    }
  }
  // SLICED TO ITS TERMINATOR, NOT TO THE NEXT CONST. This read from
  // COMPANY_BRIEF to "const TEMPORARY_WORKS", which is DEFINED ABOVE IT — so
  // the slice was empty, the two content assertions failed and the size
  // assertion PASSED on "1 words". A length check that passes on an empty
  // string is the most comfortable kind of broken test there is.
  const ci = src.indexOf("const COMPANY_BRIEF");
  const company = src.slice(ci, src.indexOf("${STANDARD}", ci));
  ok(company.length > 4000,
     "the brief was actually found before anything below measures it — a size check that passes on an empty slice proves nothing",
     company.length);
  // CHECKED ON THE RENDERED BRIEF, NOT THE SOURCE. These two sentences moved
  // into temporaryWorksBrief() in shared/constants.js on 31 December, so the
  // COMPANY_BRIEF source slice now holds the interpolation and not the words.
  // A test that reads the template instead of the output stops seeing what
  // reaches the agent, which is the only thing that matters here.
  const rendered = AGENT_BRIEFS.opportunity?.system || "";
  ok(/BS 5975 management roles, not CDM 2015 statutory duty-holders/.test(rendered),
     "and the brief separates the BS 5975 roles from the CDM 2015 duty-holders, because conflating them is how a supplier line reads as a statutory appointment");
  ok(/does not design, check or erect temporary works/.test(rendered),
     "and states what ETABLIX does not do with temporary works, not merely what it may not say");

  // THE BRIEF STILL FITS. 1,338 words was the size before this; the recorded
  // failure is a provider declining every call made with a two-thousand-word
  // brief. This is the number that makes the split above worth keeping.
  const words = company.split(/\s+/).length;
  ok(words < 1750,
     `COMPANY_BRIEF is ${words} words — under the 1,750 line, with the recorded provider failure at two thousand`,
     words);
}

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
