/**
 * THE THREE REFUSALS, CHECKED IN WHAT THE SYSTEM WRITES.
 *
 * All three failures read as ordinary, competent construction English. That
 * is exactly why an instruction is not enough and a guard is: there is
 * nothing obviously wrong with any of these sentences, and each is a claim
 * the business cannot stand behind.
 *
 * The hard half is the other direction. The same words appear legitimately
 * all day — in a clause addressed to somebody else, or in the sentence that
 * denies the thing. A guard that fires on those is turned off within a week,
 * so the false-positive tests below matter at least as much as the others.
 */
import { readFileSync } from "node:fs";
import { checkPosition, positionNotes, positionStatement, POSITION_RULES, MODEL_C_RULES, activeVoice } from "../lib/positionguard.js";

let pass = 0, fail = 0;
const ok = (c, m, saw) => {
  if (c) { pass++; console.log(`  ✓ ${m}`); }
  else { fail++; console.log(`  ✗ ${m}${saw !== undefined ? `\n      saw: ${JSON.stringify(saw).slice(0, 300)}` : ""}`); }
};
const fires = (text, rule) => checkPosition(text).findings.some((f) => f.rule === rule);

console.log("\n=== 1 · the CDM appointment, which is not ours to take ===\n");
ok(fires("ETABLIX will act as Principal Contractor for the site-services scope.", "cdm"),
   "AT-04 · acting as Principal Contractor");
ok(fires("We are appointed as the Principal Designer for the temporary works.", "cdm"),
   "appointed as Principal Designer");
ok(fires("ETABLIX shall be the principal contractor for this package.", "cdm"),
   "and the lower-case, future-tense version");
ok(fires("We will prepare the construction phase plan before works begin.", "cdm-duty"),
   "THE DUTY BY ANOTHER NAME — the construction phase plan is the Principal Contractor's");

console.log("\n=== 2 · self-delivery, which there is no plant for ===\n");
ok(fires("We will install the compound and the temporary power distribution.", "self-delivery"),
   "installing");
ok(fires("ETABLIX will construct the haul road in week four.", "self-delivery"),
   "constructing");
ok(fires("Our own plant will be mobilised in week three.", "own-plant"),
   "OWNED PLANT — the possessive is the subject, so this never names the company and is the claim all the same");
ok(fires("Our labour will be on site from Monday.", "own-plant"), "owned labour");

console.log("\n=== 3 · holding the supply chain, which the policy does not answer ===\n");
ok(fires("ETABLIX will contract the suppliers directly.", "holds-contracts"), "holding the contracts");
ok(fires("We shall appoint the subcontractors for each package.", "holds-contracts"), "appointing them");
ok(fires("We will pay the supply chain monthly against certified value.", "holds-money"), "paying them");

console.log("\n=== the sentences that must NOT fire, which decide whether anyone keeps it on ===\n");
const GOOD = `ETABLIX writes the output specification, the package boundaries and the tender documents.
We are not the Principal Contractor and we take no CDM appointment.
Nothing in this report creates or implies either appointment.
The Contractor shall prepare the construction phase plan before the construction phase begins.
The Principal Contractor remains the client or the appointed main-works contractor.
You contract every supplier; we never hold your money.
The client holds every supplier contract and pays every supplier.
We do not hold our own plant, labour or works contracts.
We specify the installation; the supplier installs it.
Our team coordinates the interfaces between packages.`;
{
  const r = checkPosition(GOOD);
  ok(r.ok, "a correct deliverable produces nothing", r.findings);
  ok(positionNotes(r).length === 0, "and no notes");
  ok(/nothing in this document claims/.test(positionStatement(r)), "the statement says so", positionStatement(r));
}
ok(!fires("We are not taking the Principal Contractor appointment.", "cdm"),
   "A DENIAL IS THE SENTENCE WE WANT TO SEE, not a breach of the thing denied");
ok(!fires("Under CDM 2015 the Principal Contractor plans and manages the construction phase.", "cdm"),
   "a statement about the regime names nobody and claims nothing");
ok(!fires("The supplier will install the cabins to the specification.", "self-delivery"),
   "somebody else installing is the arrangement, not a breach");
ok(!fires("We specify the installation rather than carrying it out.", "self-delivery"),
   "and specifying is the opposite claim");

console.log("\n=== the one legitimate exception, named explicitly ===\n");
{
  const modelC = "Under Model C, ETABLIX will contract the suppliers and we will pay the supply chain.";
  ok(checkPosition(modelC, { allow: MODEL_C_RULES }).ok,
     "an internal description of Model C passes when the rules are allowed by name");
  ok(!checkPosition(modelC, { allow: ["holds-contracts", "holds-money"] }).ok,
     "AND A HAND-TYPED ALLOWANCE IS NOW INCOMPLETE — naming only the two original rules leaves pays-the-supplier firing, which is exactly why the set is exported instead of retyped");
  ok(!MODEL_C_RULES.includes("cdm") && !MODEL_C_RULES.includes("self-delivery") && !MODEL_C_RULES.includes("own-plant"),
     "and the allowance does not reach CDM or self-delivery: Model C is prime for the site-services system only, never a Principal Contractor appointment and never own labour");
  ok(!checkPosition(modelC).ok,
     "and the same sentence without that allowance is still a breach — the exception is never implicit");
}

console.log("\n=== shape ===\n");
{
  const r = checkPosition("We will install the compound. We will install the welfare. We will install the fencing.");
  ok(r.findings.length === 1 && r.occurrences === 3,
     "one finding per rule, with the occurrences counted — three sentences are one problem", { f: r.findings.length, o: r.occurrences });
  ok(r.findings[0].sentence.length <= 180, "the quoted sentence is trimmed for a note");
}
ok(POSITION_RULES.length === 10, "ten rules across the three refusals", POSITION_RULES.map((r) => r.id));

console.log("\n=== THE PASSIVE VOICE, WHICH EVERY RULE WAS BLIND TO ===\n");
//
// Probed on 11 December 2026: all TEN rules fired on the active voice and NOT
// ONE fired on the passive. That is not ten bugs, it is one — every predicate
// is written subject-verb-object, and a construction document is written in
// the passive almost by convention. "The works shall be carried out by", "the
// compound will be established by", "the payment notice is issued by" is the
// register of a method statement, a scope of works and a contract, which is
// to say of nearly everything this guard exists to read.
//
// It had been patched three times as three separate word-order misses before
// anybody probed the whole set and found the cause. This asserts every rule,
// so the eleventh cannot quietly lack it.
{
  const fires = (text, rule) => {
    const r = checkPosition(text);
    return !r.ok && r.findings.some((f) => f.rule === rule);
  };
  const PASSIVE = [
    ["cdm", "The Principal Contractor role will be taken by us."],
    ["cdm-duty", "The construction phase plan will be prepared by ETABLIX."],
    ["self-delivery", "The compound will be installed by our team."],
    ["own-plant", "Plant and labour of our own will be mobilised."],
    ["holds-contracts", "The subcontractors are engaged by us."],
    ["holds-money", "The supply chain is paid by us."],
    ["issues-order", "The purchase order will be issued in our name."],
    ["issues-payment-notice", "The payment notice is issued by ETABLIX."],
    ["pays-the-supplier", "Payment to you will be made by us."],
    ["controls-the-site", "The site is run by ETABLIX."],
  ];
  for (const [rule, text] of PASSIVE) {
    ok(fires(text, rule), `${rule} fires on the passive: "${text}"`);
  }
  ok(PASSIVE.length === POSITION_RULES.length,
     "EVERY RULE HAS A PASSIVE PROBE — a rule added without one is a rule this file no longer covers",
     `${PASSIVE.length} probes against ${POSITION_RULES.length} rules`);

  // THE NORMALISER ONLY RENDERS WHEN THE AGENT IS US.
  ok(activeVoice("The purchase order is issued by the client.") === "",
     "a passive clause whose agent is the CLIENT produces no rendering at all, which is why the correct sentences below survive");
  ok(/we will pay/.test(activeVoice("The supply chain is paid by us.")),
     'and "paid" renders as "pay" — the irregular participles are listed by name, because the first version required -ed, -n or -t and silently skipped the one verb this guard most needs');

  // AND THE CORRECT FORMS, WHICH ARE THE POINT.
  for (const [what, text] of [
    ["the client issuing the order", "The purchase order is issued by the client."],
    ["the client giving the notice", "The payment notice is issued by the client as the paying party."],
    ["the PC preparing the plan", "The construction phase plan is prepared by the Principal Contractor."],
    ["a contractor doing the works", "The works will be carried out by the appointed contractor."],
    ["us assessing, the client paying", "ETABLIX assesses the applications, and the client certifies and pays."],
    ["the policy's site clause", "Comply with the rules of every site we enter, and with the instructions of the contractor in control of it."],
    ["us administering", "ETABLIX administers the contract on the client behalf and is not a party to it."],
    ["the denial", "ETABLIX is not a party to that contract and never holds the money."],
  ]) ok(checkPosition(text).ok,
       `and "${what}" still passes — a guard that forbids the right answer is a guard somebody disables`);
}

console.log("\n=== THE SITE, AND THE CLAUSE WRITTEN THE OTHER WAY ROUND ===\n");
//
// A draft safety line on 2 December 2026 read: "Everyone who works on, visits
// or lives next to OUR SITES goes home unharmed. One policy across all ETABLIX
// SITES, and for every SUBCONTRACTOR WE APPOINT." It passed this guard clean
// and it contradicts the company's own health and safety policy, which says
// "comply with the rules of every site WE ENTER, and with the instructions of
// THE CONTRACTOR IN CONTROL OF IT".
//
// Two separate failures. Nothing covered site control at all — the claim a
// safety policy reaches for first. And holds-contracts matched only
// "we will appoint the subcontractors", not the reversed clause that is how
// anybody actually writes it in a sentence.
{
  const fires = (text, rule) => {
    const r = checkPosition(text);
    return !r.ok && r.findings.some((f) => f.rule === rule);
  };
  ok(fires("Everyone who works on or lives next to our sites goes home unharmed.", "controls-the-site"),
     'OUR SITES — ETABLIX controls no construction site. A contractor is in control of every site it enters, and claiming the site claims the Principal Contractor position with it');
  ok(fires("One policy across all ETABLIX sites.", "controls-the-site"),
     "and a policy imposed across ETABLIX sites is the same claim with a policy attached to it");
  ok(fires("The compounds we operate are inducted weekly.", "controls-the-site"),
     "as is a compound we operate");
  ok(fires("One policy for every subcontractor we appoint.", "holds-contracts"),
     "EVERY SUBCONTRACTOR WE APPOINT — the same claim as 'we appoint the subcontractors', with the clause reversed, which is how a person writes it");
  ok(fires("We will appoint the subcontractors for the compound.", "holds-contracts"),
     "and the original word order still fires, so widening the rule did not narrow it");

  // THE COMPANY'S OWN POLICY HAS TO PASS ITS OWN GUARD.
  for (const [what, text] of [
    ["the policy's site clause", "Comply with the rules of every site we enter, and with the instructions of the contractor in control of it."],
    ["the policy's scope line", "Every person working for or on behalf of ETABLIX, on any site or premises."],
    ["attending a client's site", "We attend the client site and report to the contractor in control of it."],
    ["the denial itself", "ETABLIX does not control the site and the client holds every supplier contract."],
  ]) ok(checkPosition(text).ok,
       `and "${what}" still passes — the policy that gets this right must not fail the guard protecting it`);

  // The real H&S policy, read from the builder that produces it.
  const hs = readFileSync(new URL("../../business/policies/build-health-safety.cjs", import.meta.url), "utf8");
  ok(/every site we enter/i.test(hs) && /contractor in control/i.test(hs),
     "the health and safety policy still says it enters sites others control, which is the sentence the draft would have overwritten");
  ok(/transfers a client'?s? or a contractor'?s? own statutory duties/i.test(hs),
     "and still states that nothing it issues transfers a client's or a contractor's statutory duties to ETABLIX");
}

console.log("\n=== THE OPERATIONAL FORMS, WHICH SHIPPED PAST THIS GUARD ===\n");
//
// On 27 November 2026 a supplier replied to an approval email expecting to
// agree payment terms with ETABLIX. They were not confused: catalog.js had
// been sending "ETABLIX purchase order", "this is our payment notice", "the
// sum we intend to pay" and "ETABLIX remittance" to real suppliers, and every
// one of them passed this guard clean.
//
// TWO REASONS IT MISSED THEM, and both are worth keeping written down.
//
// First, holds-contracts and holds-money look for a VERB with "the suppliers"
// after it — the shape of a sentence in a proposal. A purchase order is a
// noun. A remittance is a noun. Neither rule could see an entire payment
// machinery addressed in the second person.
//
// Second, checkPosition skips a non-standalone rule on any sentence without
// the subject in it, and "accept our framework terms" has no subject but
// "our". own-plant already carried a comment explaining exactly this, for
// exactly this reason. The new rules repeat its flag rather than its mistake.
{
  const caught = (text, rule) => {
    const r = checkPosition(text);
    return !r.ok && r.findings.some((f) => f.rule === rule);
  };
  ok(caught("ETABLIX purchase order 1234 for the welfare units is issued at the agreed sum below.", "issues-order"),
     "AN ORDER IN OUR NAME IS THE SUPPLIER CONTRACT — the client places the order; we administer it");
  ok(caught("Set up your payment structure and accept our framework terms.", "issues-order"),
     'and so are "our framework terms" — the possessive is the subject, which is why the rule is standalone');
  ok(caught("This is our payment notice for your application 12.", "issues-payment-notice"),
     "A PAYMENT NOTICE IN OUR NAME MAKES US THE PAYER — s.110A of the Housing Grants, Construction and Regeneration Act 1996 is the paying party's statutory act, and we assess rather than certify");
  ok(caught("ETABLIX remittance — application 12 paid.", "issues-payment-notice"),
     "and a remittance is the same claim after the fact");
  ok(caught("The sum we intend to pay and its basis are set out below.", "pays-the-supplier"),
     "a sum we commit to paying is money we are holding");

  // THE CORRECT FORMS MUST STAY SAYABLE, or the rules get switched off.
  for (const [what, text] of [
    ["the client's order", "The client purchase order 1234 for the welfare units is issued at the agreed sum below, on the client framework terms."],
    ["the client's notice", "The client payment notice for your application 12 is set out below: the sum the client intends to pay."],
    ["the client paying", "ETABLIX assesses the applications, and the client certifies and pays."],
    ["us administering", "ETABLIX administers the contract on the client behalf and is not a party to it."],
    ["the denial itself", "ETABLIX is not a party to that contract and never holds the money."],
  ]) ok(checkPosition(text).ok, `and "${what}" still passes — a guard that forbids the right answer is a guard somebody disables`);
}

console.log("\n=== every outbound template is run through the live guard ===\n");
//
// NOT A COPY OF THE RULES. The templates are checked with checkPosition
// itself, so a rule added later covers them without anybody remembering to
// come back here. This is the wiring that was missing: the guard existed, the
// templates existed, and nothing ever put one through the other.
{
  const { CATEGORIES } = await import("../lib/catalog.js");
  const events = CATEGORIES.flatMap((c) => c.events);
  ok(events.length > 80, `${events.length} notification templates read`, events.length);

  const breaching = events
    .map((e) => ({ code: e.code, r: checkPosition(`${e.subject}. ${e.line}`) }))
    .filter((x) => !x.r.ok)
    .map((x) => `${x.code}: ${x.r.findings.map((f) => f.rule).join(", ")}`);
  ok(breaching.length === 0,
     "NO TEMPLATE CLAIMS A POSITION THE BUSINESS CANNOT STAND BEHIND — these are the only sentences the platform sends without a human writing them, so they are the last place a prohibition should be checked and the first place it was not",
     breaching);

  // The scope of works is written by an agent and read by a supplier.
  const ai = readFileSync(new URL("../lib/ai.js", import.meta.url), "utf8");
  const scope = ai.slice(ai.indexOf("COMMERCIAL BASIS"), ai.indexOf("COMMERCIAL BASIS") + 600);
  ok(/CLIENT'S framework terms/.test(scope),
     "draftScope tells the agent the framework terms are the CLIENT'S, not ours");
  ok(/Never write that ETABLIX places the order/.test(scope) && /s\.110A/.test(scope),
     "and names the statutory section, so an agent asked why has the answer rather than a rule");
}
ok(checkPosition("").ok, "empty text claims nothing");
ok(checkPosition(null).ok, "and neither does nothing at all");

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
