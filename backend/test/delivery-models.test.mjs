/**
 * THE APPOINTMENT IS A FACT THE PLATFORM HOLDS, NOT A THING PEOPLE REMEMBER.
 *
 * Two separate failures are pinned here, and they are different in kind.
 *
 * The first is a misstatement. Seven deliverables write text that names a
 * contracting party — an Employer's Requirements clause, an interface matrix
 * row, a payment mechanism. Which party is correct depends entirely on the
 * delivery model the engagement was signed under, and nothing used to tell the
 * agent which one that was. "ETABLIX contracts the suppliers" under an
 * Advisory appointment is not a style error: it is a material misstatement of
 * the commercial arrangement, in a document the client issues to the market.
 *
 * The second is an offer the company cannot stand behind. Model C — Prime
 * Service Contractor — is designed, priced and gated in this system, which is
 * precisely what made it quotable and openable from a screen. The
 * professional indemnity policy in force insures a consultant and does not
 * respond to holding works contracts, so a Model C quotation or engagement
 * offers something that cannot be performed. Every control over that is keyed
 * off one flag, and these tests exist so the flag cannot quietly stop being
 * read.
 *
 * The public pages are tested too. A page that offers the model is an offer
 * however carefully the internal routes refuse it.
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");

const {
  DELIVERY_MODELS, OFFERABLE_MODELS, DELIVERY_INVARIANTS, DELIVERY_MODEL_FIELD,
  deliveryModel, deliveryModelByCode, deliveryModelLabel, deliveryBrief,
} = await import("../../shared/constants.js");
const { MODELS, offerableModels } = await import("../lib/clientflow.js");

let pass = 0, fail = 0;
const ok = (c, m, saw) => {
  if (c) { pass++; console.log(`  ✓ ${m}`); }
  else { fail++; console.log(`  ✗ ${m}${saw !== undefined ? `\n      saw: ${saw}` : ""}`); }
};
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

console.log("\n=== three models, and only two of them are for sale ===\n");

ok(DELIVERY_MODELS.length === 3, "all three are recorded — the one we cannot sell is designed, not deleted",
   DELIVERY_MODELS.map((m) => m.code).join(","));
ok(OFFERABLE_MODELS.length === 3,
   "AT-01 · all three are offerable — the director opened Model C on 22 December 2026 for delivery from 4 January 2027",
   OFFERABLE_MODELS.map((m) => m.code).join(","));

const prime = deliveryModel("prime");
ok(prime && prime.offerable === true,
   "AT-02 and AT-03 · Model C is open, which is what the engagement and document routes allow on", prime && prime.offerable);
ok(prime && prime.commencesFrom === "2027-01-04",
   "and it carries the date delivery commences, so a document states it rather than somebody remembering it", prime && prime.commencesFrom);

/*
 * THE GUARD DID NOT GO AWAY, IT MOVED. It used to assert the flag was false.
 * The flag is now true by a decision somebody took on a date, so the thing
 * worth protecting is no longer the flag — it is the REASON the flag was ever
 * false, which is an insurance fact no code can check. Erasing it would leave
 * a future reader with an open model and no idea what it rests on.
 */
ok(prime && /insures a consultant|does not respond to holding works contracts/i.test(prime.condition || ""),
   "AND THE INSURANCE PRECONDITION IS STILL ON THE RECORD: a consultant's policy does not answer works contracts, and cover that does must be in force before a Model C engagement is signed",
   prime && prime.condition);
ok(prime && /Justin Nseya/.test(prime.condition || ""),
   "with the person it belongs to named on it, because a precondition nobody owns is one nobody checks", prime && prime.condition);

ok(deliveryModelByCode("c") === prime && deliveryModelByCode("A") === deliveryModel("advisory"),
   "the commercial side's A/B/C resolves to the same three records — one set of facts, not two");

console.log("\n=== the invariants hold under every model ===\n");

const inv = DELIVERY_INVARIANTS.join(" ");
ok(/Principal Contractor/i.test(inv) && /Never ETABLIX|holds neither/i.test(inv),
   "CDM Principal Contractor and Principal Designer are never ETABLIX, under any model");
ok(/release decision/i.test(inv), "the release decision is the client's");
ok(/isolations|permits/i.test(inv), "operational authority on a live site is the client's or the operator's");
ok(/never holds the client's supply-chain money/i.test(inv),
   "under A and B we never hold the client's supply-chain money");

console.log("\n=== the money side and the responsibility side cannot drift ===\n");

for (const m of Object.values(MODELS)) {
  const d = deliveryModelByCode(m.id);
  ok(Boolean(d) && m.offerable === d.offerable && m.holdsSupplierContracts === d.holdsSupplierContracts,
     `Model ${m.id} carries the shared record's facts rather than its own copy`,
     `${m.offerable} / ${m.holdsSupplierContracts}`);
}
ok(offerableModels().length === 3 && offerableModels().some((m) => m.id === "C"),
   "the commercial side offers all three, Model C included, from the director's instruction of 22 December 2026",
   offerableModels().map((m) => m.id).join(","));

console.log("\n=== the appointment reaches the agent as facts ===\n");

const a = deliveryBrief("advisory");
ok(/Model A — Advisory/.test(a) && /supplier contracts are held by the client/i.test(a),
   "under Advisory the agent is told the client holds the contracts");
ok(/enquiry and the evaluation are run by the client/i.test(a),
   "and that the client runs the enquiry");

const b = deliveryBrief("integrator");
ok(/supplier contracts are held by the client/i.test(b) && /enquiry and the evaluation are run by ETABLIX/i.test(b),
   "under Management Integrator the client still holds the contracts and ETABLIX runs the enquiry");
ok(/suppliers are paid by the client/i.test(b),
   "and the client still pays the suppliers — we never hold their money");

const none = deliveryBrief("");
ok(/No delivery model has been recorded/i.test(none) && /write nothing that\s*\nstates who holds/i.test(none),
   "with no model recorded the agent is forbidden from stating who contracts at all");
ok(/leave it open|decision the client must take/i.test(none),
   "and told to leave it as an open client decision — a visible gap, not a guess");

for (const brief of [a, b, none]) {
  ok(/Principal Contractor/i.test(brief), "every appointment clause carries the CDM invariant with it");
}

console.log("\n=== the deliverables that name a contracting party ask which model ===\n");

for (const id of ["site-requirements", "village-requirements", "tender-pack",
                  "procurement", "interface-register", "mobilisation-review",
                  // A bid response is an offer to a buyer, so it is the single
                  // worst place for the wrong model. It used to ask for the
                  // intended model as free text in the same box as everything
                  // else — which is a second answer that can disagree with the
                  // engagement, and a box somebody can type "Model C" into.
                  "bid-response"]) {
  const mod = await import(`../lib/pipelines/${id}.js`);
  const f = (mod.FIELDS || []).find((x) => x.name === DELIVERY_MODEL_FIELD.name);
  ok(Boolean(f), `${id} asks which delivery model the appointment is under`);
}

ok(DELIVERY_MODEL_FIELD.required !== true,
   "the field is not required — a required select would silently default to Advisory");
ok(DELIVERY_MODEL_FIELD.options.includes("") && DELIVERY_MODEL_FIELD.options.includes("prime"),
   "it offers blank and the offerable models, Prime now among them",
   DELIVERY_MODEL_FIELD.options.join(","));

console.log("\n=== an agent that carries the field gets the clause, one that does not is untouched ===\n");

const ai = read("backend/lib/ai.js");
ok(/carriesModel/.test(ai) && /\$\{brief\.system\}\$\{appointment\}/.test(ai),
   "runAgent appends the appointment to the system prompt on both the pipeline and single-call paths");
ok((ai.match(/\$\{brief\.system\}\$\{appointment\}/g) || []).length === 2,
   "both paths, not one — a single-call agent would otherwise write with no appointment",
   (ai.match(/\$\{brief\.system\}\$\{appointment\}/g) || []).length);

console.log("\n=== Model C cannot be quoted or contracted from a screen ===\n");

const docs = read("backend/routes/docs.js");
ok(/OFFERABLE_MODELS\.map\(deliveryModelLabel\)/.test(docs),
   "the fee quotation's delivery-model options come from the offerable list");
ok(!/Model C — Prime Service Contractor"\]/.test(docs) && !/"Model C/.test(docs),
   "no hard-coded Model C option is left in the document templates");
ok(/function deliveryModelBreach/.test(docs) && /deliveryModelBreach\(data\)/.test(docs),
   "and the route refuses one posted directly, because a dropdown is not a control");

const clients = read("backend/routes/clients.js");
ok(/m\.offerable === false/.test(clients) && /not open for appointment/i.test(clients),
   "THE ROUTE'S REFUSAL PATH SURVIVES the model being opened — it is the mechanism, not the verdict, and a fourth model or a model closed again would need it");
ok(/appointmentInput/.test(clients),
   "and the model travels from the signed engagement into every run started from it");

console.log("\n=== the public pages do not offer what the policy will not answer ===\n");

for (const page of ["frontend/public/index.html", "frontend/public/what-we-offer.html",
                    "frontend/public/how-it-works.html", "frontend/public/llms.txt",
                    "frontend/public/policies/terms.html"]) {
  const html = read(page);
  if (!/Prime Service Contractor/i.test(html)) continue;
  ok(/4 January 2027/i.test(html),
     `${page} states when delivery under the model commences`);
  /*
   * AND IT MAKES NO INSURANCE CLAIM EITHER WAY. The page used to publish the
   * reason the model was shut. Opening it does not license the opposite
   * sentence: whether cover answering works contracts is in force is a fact
   * about a policy, not about this repository, and a page that asserted it
   * would be the confident-document-resting-on-a-missing-fact the standard
   * names as the worst thing this platform can produce.
   */
  ok(!/fully insured|cover is in place|insured for works contracts/i.test(html),
     `${page} claims no insurance position for the model, in either direction`);
}

const offer = read("frontend/public/what-we-offer.html");
ok(!/Choose Prime Service Contractor when/i.test(offer),
   "the page no longer tells a reader when to choose it — that sentence was the offer");

console.log("\n=== the commencement date is written in the tense the calendar is in ===\n");
/*
 * FOURTEEN SENTENCES ACROSS SIX PUBLIC SURFACES SAY THE MODEL "COMMENCES ON
 * 4 JANUARY 2027", AND NOTHING COMPARES THAT TO THE CLOCK.
 *
 * They are correct today. On the day after the date they are still literally
 * true and read as though the site has not been touched since — the same
 * failure as the copyright line that said 2026 four days before 2027, which
 * is guarded in brand-naming.test.mjs for the same reason: a dated statement
 * nobody checks is a statement that goes wrong and does not know it.
 *
 * This does not write the replacement copy, because what it should say once
 * delivery has started is a decision ("runs today", "has run since January",
 * something about the first appointment) and not a find-and-replace. It
 * fails the build on the day, with the surfaces listed, so somebody decides.
 *
 * It also cannot fire early: while the date is in the future the future
 * tense is right, and the assertion passes without reading anything.
 */
{
  const prime = DELIVERY_MODELS.find((m) => m.code === "C");
  const commences = prime && prime.commencesFrom ? new Date(prime.commencesFrom + "T00:00:00Z") : null;
  ok(Boolean(commences) && !Number.isNaN(commences.getTime()),
     "Model C carries a commencement date to check against", prime && prime.commencesFrom);

  if (commences && Date.now() >= commences.getTime()) {
    // Written as a word list rather than the formatted date, so a page using
    // "4 January 2027" and one using "4 JANUARY 2027" are both caught.
    const FUTURE = /(commences?(?:\s+delivery)?\s+on|delivery\s+from|from)\s+4\s+january\s+2027/i;
    const surfaces = [];
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const f = path.join(dir, e.name);
        if (e.isDirectory()) walk(f);
        else if (/\.(html|txt)$/.test(e.name)) surfaces.push(f);
      }
    };
    walk(path.join(ROOT, "frontend/public"));
    const stale = surfaces.filter((f) => FUTURE.test(fs.readFileSync(f, "utf8"))).map((f) => path.relative(ROOT, f));
    ok(stale.length === 0,
       `delivery under Model C began on ${prime.commencesFrom} and these surfaces still promise it in the future tense — decide what they should say now and say it`,
       stale.join(", "));
  } else {
    ok(true, `the commencement date is still ahead (${prime.commencesFrom}), so the future tense is correct and nothing is checked`);
  }
}

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
