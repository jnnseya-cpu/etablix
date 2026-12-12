/**
 * Agent 2 end to end: an invitation in, a numbered bid file out.
 *
 *   BASE=http://localhost:3391 node backend/test/bid.e2e.mjs
 *
 * WHAT THIS PROVES, AND WHY EACH PART OF IT WAS WORTH PROVING.
 *
 * Agent 2 was a single call with a 16,000-token ceiling and six headings. It
 * is now a seven-pass pipeline with a machine gate, and every one of those
 * words is a place the wiring can be wrong in a way that does not fail
 * loudly. The splitter takes sections BY NUMBER, not by title, so another
 * agent's content landing in the bid file's fields produces a document that
 * looks perfectly correct. That has happened twice in this system's life.
 *
 * So this walks the whole route against the mock:
 *
 *   1. the run is accepted, backgrounded and reports its own seven stages
 *      rather than borrowing the diagnostic's six
 *   2. the submission-completeness check runs, and its result is stored ON
 *      THE RUN — so the bid file prints the result the desk approved against
 *      rather than a second one worked out later from the same text
 *   3. an approved run mints a numbered BID document, each part printing on
 *      its own, which is how a bid is actually uploaded
 *   4. the completeness table appears in the document, headed as a
 *      COMPLETENESS check rather than an issue check — the tender pack's
 *      wording, which describes the opposite direction of travel
 */
const B = process.env.BASE || "http://localhost:3391";

/**
 * A VIEW TOKEN FOR A LINK THAT A BROWSER WOULD CLICK.
 *
 * sessionFromQuery() takes only these: a session token in a query string is a
 * full API credential in a URL, which is the hole the view token closes, so
 * the server refuses one here exactly as it would in a page.
 */
let _vt = "";
async function viewToken() {
  if (_vt) return _vt;
  const res = await fetch(`${B}/api/auth/view-token`, { headers: { authorization: `Bearer ${T}` } });
  _vt = (await res.json()).token;
  return _vt;
}
let pass = 0, fail = 0;
const ok = (c, m, x) => { c ? (pass++, console.log("  ✓ " + m)) : (fail++, console.log("  ✗ " + m + (x !== undefined ? "  → " + JSON.stringify(x).slice(0, 400) : ""))); };
const J = async (r) => { const t = await r.text(); try { return JSON.parse(t); } catch { return { _raw: t.slice(0, 400) }; } };
const api = async (p, o = {}, tok) => {
  const h = { ...(o.headers || {}) };
  if (tok) h.Authorization = "Bearer " + tok;
  if (o.json) { h["Content-Type"] = "application/json"; o.body = JSON.stringify(o.json); o.method = o.method || "POST"; }
  const r = await fetch(B + p, { ...o, headers: h });
  return { status: r.status, body: await J(r) };
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

console.log("\n=== Agent 2: an invitation in, a numbered bid file out ===\n");

let r = await api("/api/auth/login", { json: { email: "admin@etablix.com", password: "etablix-admin-2026" } });
const T = r.body.token;
ok(r.status === 200, "admin signs in");

// --- the agent is registered as a pipeline, with its own stages
console.log("\n--- the agent\n");
{
  const g = await api("/api/agents", {}, T);
  const a = (g.body.agents || []).find((x) => x.id === "bid");
  ok(Boolean(a), "Agent 2 is in the catalogue");
  ok(/Bid & Requirements/.test(a?.name || ""), a?.name);
  ok((a?.fields || []).length >= 8, `it asks for ${a?.fields?.length} inputs, not two`, a?.fields?.map((f) => f.name));
  const required = (a?.fields || []).filter((f) => f.required).map((f) => f.name);
  ok(required.includes("documents") && required.includes("deadline"),
     "the invitation and the deadline are both required — a bid file with no deadline cannot have a timetable", required);
  ok((a?.fields || []).some((f) => f.name === "evidence"),
     "and it asks what we can actually evidence, which is the input that stops an invented certificate");
}

// --- THE ESTIMATE OF RECORD, FIRST
//
// The cross-check can read a pasted table, and a pasted table is a copy: it
// is correct at the moment it was taken and at no moment after. The estimate
// of record is a run of the estimating engine, and the bid names it rather
// than retyping it. So the estimate is priced first, here, and the bid run
// below points at it.
console.log("\n--- the estimate of record\n");
const efd = new FormData();
efd.append("title", "Priced schedule for ITT-2026-114");
efd.append("inputs", JSON.stringify({
  records: JSON.stringify({
    asAt: "2026-09-01",
    lines: [
      // All ten lineage fields, because the engine refuses a line missing any
      // one of them — a line nobody can say later what it was priced from is
      // unpriced, not priced badly. The refusal is the engine's and is not
      // worked around here.
      { id: "1.01", what: "Preliminaries and site establishment, on the AS-1 basis", quantity: 1, unit: "item", rate: 148000, total: 148000,
        source: "firm_quote", sourceDate: "2026-08-20", currency: "GBP", quantityBasis: "measured from the tender layout",
        productivity: "n/a, lump sum", validUntil: "2026-11-30", exclusions: ["HV supply"], escalation: "fixed to 2027-03",
        confidence: "firm_quote", approvedBy: "J Nseya" },
      { id: "1.02", what: "Welfare and accommodation, 60 weeks", quantity: 60, unit: "wk", rate: 1600, total: 96000,
        source: "firm_quote", sourceDate: "2026-08-20", currency: "GBP", quantityBasis: "60 weeks from the tender programme",
        productivity: "n/a, hire rate", validUntil: "2026-11-30", exclusions: ["consumables"], escalation: "fixed to 2027-03",
        confidence: "firm_quote", approvedBy: "J Nseya" },
    ],
  }),
}));
const eStarted = await fetch(`${B}/api/agents/estimating/run`, { method: "POST", headers: { Authorization: "Bearer " + T }, body: efd });
const eBody = await J(eStarted);
const estimateRunId = eBody.run?.id;
ok(eStarted.status === 202 && Boolean(estimateRunId), `the estimating engine runs (${eStarted.status})`, eBody);

let eRun = null;
for (let i = 0; i < 300; i += 1) {
  const g = await api(`/api/agents/runs/${estimateRunId}`, {}, T);
  eRun = g.body.run || g.body;
  if (eRun?.status && eRun.status !== "running") break;
  await wait(1000);
}
ok(eRun?.status === "awaiting_approval", `and finishes (${eRun?.status})`, eRun?.notes);
ok((eRun?.machine?.result?.lines || []).length === 2,
   "carrying a priced schedule of two admissible lines", eRun?.machine?.result?.refused);

// --- run it
console.log("\n--- the run\n");
const fd = new FormData();
fd.append("title", "Bid e2e — ITT-2026-114");
fd.append("inputs", JSON.stringify({
  client: "A contracting authority",
  project: "Site establishment and welfare, 60 weeks",
  deadline: "12:00 on 15 September 2026",
  documents: "INVITATION TO TENDER ITT-2026-114 rev C. 4.2 The Tenderer shall submit a method statement of no more than six pages. 5.1 Prices shall be submitted on the Employer's pricing template. 6.4 Evidence of public liability insurance of not less than £10m.",
  evidence: "Public liability £5m bound; £10m quoted, not yet bound. No SSIP registration held.",
  context: "We intend to bid Management Integrator.",
  // THE ESTIMATE NAMED, NOT PASTED. The register's claims about where each
  // allowance sits are tested against the schedule the engine admitted,
  // which is the same object the price was approved from.
  estimaterun: `Run ${estimateRunId}`,
}));
const started = await fetch(`${B}/api/agents/bid/run`, { method: "POST", headers: { Authorization: "Bearer " + T }, body: fd });
const startedBody = await J(started);
ok(started.status === 202, `the run is accepted and backgrounded (${started.status})`, startedBody);
const id = startedBody.run?.id;
ok(Boolean(id), "with a run id");

{
  const stages = startedBody.run?.stages || [];
  ok(stages.length === 7, `it reports seven stages of its own (${stages.length})`, stages.map((s) => s.key));
  ok(stages.map((s) => s.key).join(",") === "reconcile,b1_2,b3,b4,b5_6,b7_8,final",
     "in the bid file's own order — b3 before b4, so the responses are written against the checklist",
     stages.map((s) => s.key));
  ok(!stages.some((s) => /demand model/i.test(s.label)),
     "and not the diagnostic's stages, which it used to borrow", stages.map((s) => s.label));
}

let run = null;
for (let i = 0; i < 300; i += 1) {
  const g = await api(`/api/agents/runs/${id}`, {}, T);
  run = g.body.run || g.body;
  if (run?.status && run.status !== "running") break;
  await wait(1000);
}
ok(run?.status === "awaiting_approval", `it finishes and waits for approval (${run?.status})`, run?.notes);
ok(!run?.truncated, "and is not cut off");

// --- the gate
console.log("\n--- the submission-completeness check\n");
{
  const c = run?.bidCheck;
  ok(Boolean(c), "the check ran and its result is stored on the run", Object.keys(run || {}));
  ok(c?.required === 3, `three required deliverables found (${c?.required})`);
  ok(c?.matched === 3, `all three have a drafted response (${c?.matched})`);
  ok(c?.undated?.length === 0, "every deadline is a date", c?.undated);
  ok(c?.ok === true, "so the bid passes the gate", c);
  ok((run?.notes || []).every((n) => !/NO RESPONSE|not dates|COULD NOT BE CHECKED/.test(n)),
     "and there is no completeness note — a bid that reconciles produces none", run?.notes);
}

// --- the registers against the price
//
// The register reconciliation reads the bid file against itself. This one
// leaves the document and reads the estimate, which is the only way to tell a
// risk whose allowance is in the price from one whose allowance is a sentence
// saying it is.
{
  const rec = run?.estimateRecord;
  ok(rec?.ok === true && rec?.runId === estimateRunId,
     "the bid read the estimate of record, resolved from the run it named", rec);
  ok(rec?.approved === false && /awaiting_approval/.test(rec?.say || ""),
     "AN UNAPPROVED ESTIMATE IS STILL READ AND SAID TO BE UNAPPROVED — a bid and its estimate are worked up at the same time, and a check that waits for approval only ever runs after it was useful",
     rec?.say);

  const x = run?.estimateCrossCheck;
  ok(Boolean(x), "the cross-check ran against it", Object.keys(run || {}));
  ok(x?.compared?.pricedLines === 2, `both priced lines were read (${x?.compared?.pricedLines})`, x?.compared);
  ok(x?.source?.kind === "run" && x?.source?.runId === estimateRunId,
     "and the result records WHICH estimate it read — a copy and the record look identical afterwards", x?.source);
  ok(x?.ok === true, "the registers reconcile to the price", x);
  ok((run?.notes || []).every((n) => !/NOT IN THE PRICE|FUNDED TWICE|DOES NOT EXIST|ESTIMATE OF RECORD WAS NOT READ/.test(n)),
     "so it writes no note either", run?.notes);
}

// --- approve, then mint
console.log("\n--- the numbered bid file\n");
r = await api(`/api/agents/runs/${id}/decision`, { json: { decision: "approve", note: "Reviewed for the e2e" } }, T);
ok(r.status === 200, `the run is approved (${r.status})`, r.body);

r = await api(`/api/docs/from-run/${id}`, {}, T);
ok(r.status === 200, `it drafts into a document (${r.status})`, r.body);
ok(r.body.template === "bidfile", `as a bid file, not a tender pack (${r.body.template})`);
ok(r.body.runId === id, "carrying the run it came from, so it can be traced and re-minted");
ok(r.body.missing?.length === 0, "with every one of the eight parts found", r.body.missing);
ok(/complete against the invitation's own checklist/.test(r.body.data?.packStatement || ""),
   "and the completeness result travels onto the document", (r.body.data?.packStatement || "").slice(0, 120));
ok(new RegExp(`read from estimating run ${estimateRunId}`).test(r.body.data?.packStatement || ""),
   "ALONGSIDE THE REGISTERS AGAINST THE PRICE — a bid file that certifies its submission was complete and says nothing about whether the allowances are in the estimate has certified the easier of the two",
   r.body.data?.packStatement);
ok(r.body.issue?.required === true && r.body.issue?.ok === false,
   "THE DRAFT ALREADY SAYS IT CANNOT BE ISSUED — said here rather than at the mint, because somebody who learns at four o'clock that a challenge is needed has lost the afternoon they needed to run it",
   r.body.issue);
ok(/without an independent challenge/.test(r.body.issue?.say || ""), "naming what is missing", r.body.issue?.say);

const draft = r.body;

// --- the issue gate --------------------------------------------------------
//
// A bid file is not numbered without an independent challenge. This is the
// obligation that stops Agent 14 being a challenger nobody invokes, and it
// is checked HERE, at the mint, because a control that can be walked past at
// four o'clock on the day of the deadline is not a control.
console.log("\n--- the issue gate\n");
r = await api("/api/docs/generate", {
  json: { template: "bidfile", data: { ...draft.data, handover: "2026-09-01" }, runId: id },
}, T);
ok(r.status === 409, `AN UNCHALLENGED BID FILE IS NOT ISSUED (${r.status})`, r.body);
ok(/may not be issued without an independent challenge/.test(r.body?.error || ""), "and it says what to do about it", r.body?.error);
ok(r.body?.gate?.reason === "no_challenge", "naming the reason so a screen can act on it", r.body?.gate);

r = await api("/api/docs/generate", {
  json: { template: "bidfile", data: { ...draft.data, handover: "2026-09-01" }, runId: id, challengeRunId: id },
}, T);
ok(r.status === 409 && r.body?.gate?.reason === "wrong_agent",
   "and nor does naming the bid's OWN run as its challenge — another agent's output is not an independent review of this one", r.body?.gate);

// The real sequence: run the challenger, approve it, then issue.
const cfd = new FormData();
cfd.append("title", "Challenge of the bid file");
cfd.append("inputs", JSON.stringify({
  client: "A client", project: "Site establishment",
  under_review: "The drafted bid file", requirement: "The invitation",
  evaluation: "SUB-1 30%", commitments: "the price", evidence: "the schedule",
  programme: "three weeks", authority: "no limit recorded", authorRun: `Run ${id}`,
}));
const cStarted = await fetch(`${B}/api/agents/challenge/run`, { method: "POST", headers: { Authorization: "Bearer " + T }, body: cfd });
const cBody = await J(cStarted);
const challengeId = cBody.run?.id;
ok(cStarted.status === 202 && Boolean(challengeId), "the challenger runs against the bid");

let cRun = null;
for (let i = 0; i < 300; i += 1) {
  const g = await api(`/api/agents/runs/${challengeId}`, {}, T);
  cRun = g.body.run || g.body;
  if (cRun?.status && cRun.status !== "running") break;
  await wait(1000);
}
ok(cRun?.status === "awaiting_approval", `it finishes (${cRun?.status})`);

r = await api("/api/docs/generate", {
  json: { template: "bidfile", data: { ...draft.data, handover: "2026-09-01" }, runId: id, challengeRunId: challengeId },
}, T);
ok(r.status === 409 && r.body?.gate?.reason === "unapproved",
   "an unapproved challenge does not release the bid either — an unreviewed challenge is an opinion", r.body?.gate);

await api(`/api/agents/runs/${challengeId}/decision`, { json: { decision: "approve", note: "Reviewed for the e2e" } }, T);

r = await api("/api/docs/generate", {
  json: { template: "bidfile", data: { ...draft.data, handover: "2026-09-01" }, runId: id, challengeRunId: challengeId },
}, T);
ok(r.status === 409 && r.body?.gate?.reason === "critical_open",
   "AND A CRITICAL FINDING STILL BLOCKS IT — critical is corrected or the bid does not go, and it cannot be disposed of", r.body?.gate);
ok(/likely disqualification/.test(r.body?.error || ""), "in the words of the specification", r.body?.error);

r = await api("/api/docs/generate", {
  json: { template: "bidfile", data: { ...draft.data, handover: "2026-09-01" }, runId: id, challengeRunId: challengeId, acceptCritical: true, force: true, override: true },
}, T);
ok(r.status === 409, "and there is no override that gets past it — a gate with a bypass is a suggestion", r.body?.gate?.reason);

// --- what a desk actually does ---------------------------------------------
//
// The two critical findings are correct for that bid, so the way through the
// gate is to fix the bid, not to argue with the gate. The bid is corrected
// and challenged again — which is the sequence this whole control exists to
// produce, and the reason the mock can tell a corrected submission from the
// one it first saw.
console.log("\n--- fix the bid, challenge it again\n");
const c2 = new FormData();
c2.append("title", "Challenge of the corrected bid file");
c2.append("inputs", JSON.stringify({
  client: "A client", project: "Site establishment",
  under_review: "THE BID HAS BEEN CORRECTED: SUB-4 is now answered in full and the fitness-for-purpose sentence in section 4 has been replaced with reasonable skill and care.",
  requirement: "The invitation", evaluation: "SUB-1 30%", commitments: "the price",
  evidence: "the schedule", programme: "three weeks", authority: "signing limit recorded",
  authorRun: `Run ${id}`,
}));
const c2Started = await fetch(`${B}/api/agents/challenge/run`, { method: "POST", headers: { Authorization: "Bearer " + T }, body: c2 });
const c2Id = (await J(c2Started)).run?.id;
let c2Run = null;
for (let i = 0; i < 300; i += 1) {
  const g = await api(`/api/agents/runs/${c2Id}`, {}, T);
  c2Run = g.body.run || g.body;
  if (c2Run?.status && c2Run.status !== "running") break;
  await wait(1000);
}
ok(c2Run?.status === "awaiting_approval", "the second challenge finishes");
ok(c2Run?.challengeCheck?.ok === true, "and passes its own check", c2Run?.challengeCheck?.lensesMissing);
ok((c2Run?.challengeCheck?.critical || []).length === 0, "with no critical finding left open");
ok((c2Run?.challengeCheck?.high || []).length >= 1,
   "though a high finding remains, carrying an authorised disposition — cleared is not the same as clean", c2Run?.challengeCheck?.high);
await api(`/api/agents/runs/${c2Id}/decision`, { json: { decision: "approve", note: "Reviewed for the e2e" } }, T);

console.log("\n--- the numbered bid file\n");
r = await api("/api/docs/generate", {
  json: { template: "bidfile", data: { ...draft.data, handover: "2026-09-01" }, runId: id, challengeRunId: c2Id },
}, T);
ok(r.status === 201, `THE CORRECTED BID ISSUES (${r.status})`, r.body);
ok(r.body.challenge && /no critical open/.test(r.body.challenge.say), "and the release says what challenged it", r.body?.challenge?.say);
ok(r.body.document?.challengeRunId === c2Id,
   "with the challenge recorded on the document itself, so \"was this reviewed\" is answered by the record rather than by memory");

const doc = r.body.document;
ok(/^BID-/.test(doc?.number || ""), `numbered in its own series (${doc?.number})`);
ok(doc?.runId === id, "and records the run on the row itself");

// --- the parts, which is how a bid is uploaded
{
  const p = await api(`/api/docs/${doc.id}/parts`, {}, T);
  ok(p.status === 200 && (p.body.parts || []).length === 8, `it prints as eight separate parts (${(p.body.parts || []).length})`, p.body);
  const one = await fetch(`${B}/api/docs/${doc.id}/render?part=4&token=${encodeURIComponent(await viewToken())}`);
  const html = await one.text();
  ok(one.status === 200, `part 4 renders on its own (${one.status})`);
  ok(/SUB-1/.test(html), "carrying the drafted responses");
  const whole = await (await fetch(`${B}/api/docs/${doc.id}/render?token=${encodeURIComponent(await viewToken())}`)).text();
  ok(/Completeness check/.test(whole), "and the check is headed Completeness check, not Issue check");
  ok(!/Issue check/.test(whole), "the tender pack's wording does not leak in — it describes the opposite direction");
  ok(/EVIDENCE REQUIRED/.test(whole),
     "the evidence we do not hold is on the page as EVIDENCE REQUIRED rather than invented");
  ok(/not a main contractor|does not tender for the design/.test(whole),
     "and the legal note keeps ETABLIX out of main-works scope");
  const outOfRange = await fetch(`${B}/api/docs/${doc.id}/render?part=9&token=${encodeURIComponent(await viewToken())}`);
  ok(outOfRange.status >= 400, `a part that does not exist is refused rather than clamped (${outOfRange.status})`);
}

console.log(`\n=== ${pass} passed, ${fail} failed ===\n`);
process.exit(fail ? 1 : 0);
