/**
 * ETABLIX AI engine — the brain behind the seven-agent workforce.
 *
 * An administrator connects the AI provider (an Anthropic API key) in
 * the Control Desk, exactly like the VERYX and CONSTRUX connections:
 * the key is stored server-side only and never returned unmasked.
 * Once connected, every agent runs for real — each with a role-specific
 * system prompt that encodes ETABLIX's operating rules and, hard-coded,
 * its approval boundary: agents produce recommendations and drafts;
 * they never appoint, pay, contact, approve or accept anything.
 *
 * Every run is stored awaiting human approval. Approval or rejection is
 * a named human action, recorded on the run and announced in-app.
 */

import Anthropic, { betaRefusalFallbackMiddleware } from "@anthropic-ai/sdk";
import { ENGINES as DETERMINISTIC } from "./engines/index.js";
import { getSettings, saveSettings } from "./store.js";
import { runPipeline, pipelineSpec, DIAGNOSTIC_SPEC, STANDARD, DIAGNOSTIC_STAGES, CONTINUATION_GUARD, STALL_CHARS, PASS_CHAR_CEILING, continuationInstruction } from "./diagnostic.js";
import * as SR from "./pipelines/site-requirements.js";
import * as MR from "./pipelines/mobilisation-review.js";
import * as VR from "./pipelines/village-requirements.js";
import * as PR from "./pipelines/procurement.js";
import * as TP from "./pipelines/tender-pack.js";
import * as BR from "./pipelines/bid-response.js";
import * as CR from "./pipelines/control-report.js";
import * as IR from "./pipelines/interface-register.js";
import * as CH from "./pipelines/challenge.js";
import { splitPipelineOutput } from "./sections.js";
import { reconcileScopeToPrice, packNotes } from "./tenderpack.js";
import { reconcileChecklistToResponse, bidNotes } from "./bidcheck.js";
import { reconcilePaymentsToEarned, controlNotes } from "./controlcheck.js";
import { reconcileRegisterToMovements, interfaceNotes } from "./interfacecheck.js";
import { reconcileChallenge, challengeNotes } from "./challengecheck.js";
import {
  reconcileTenderRegisters, checkSiteVisit, tenderNotes,
  reconcileRegistersToEstimate, estimateLines, estimateCrossNotes,
} from "./tendercheck.js";
import { estimateOfRecord, estimateOfRecordNotes } from "./estimateofrecord.js";
import { checkPosition, positionNotes } from "./positionguard.js";
import { briefForAgent, briefBlock } from "./trendintel/platform.js";
import { meter, callFromUsage, budgetFor, summarise } from "./l7/acu.js";
import { deliveryBrief, DELIVERY_MODEL_FIELD } from "../../shared/constants.js";

const DEFAULT_MODEL = "claude-opus-5";

/**
 * WHERE A DECLINED REQUEST GOES INSTEAD.
 *
 * These models carry safety classifiers that can decline a request outright.
 * The reply comes back as a normal response with stop_reason "refusal" rather
 * than an error, and the documented remedy is to send the same request to
 * another model: a classifier that declines one does not usually decline all.
 *
 * This matters here because it happened. An approach draft was declined
 * repeatedly, the brief was rewritten twice chasing it, and the feature was
 * unusable for an afternoon while the remedy sat in the refusal message the
 * whole time. Reading the error before theorising about it would have been
 * quicker.
 *
 * One fallback, a different family from the default, so a refusal from one
 * classifier is not simply met by the same classifier again.
 */
const FALLBACK_MODEL = process.env.ETABLIX_AI_FALLBACK_MODEL || "claude-sonnet-5-5";

/**
 * The key comes from the environment first.
 *
 * It used to live only in the settings collection, which means in db.json in
 * plain text — and therefore inside every backup archive that gets copied
 * around. The environment is the right place for it. Storage in the database
 * still works, so an administrator can paste a key into the Control Desk
 * without a redeploy, but it is second choice and the server says so at boot.
 */
export function getProvider() {
  const stored = getSettings().ai_provider || {};
  const fromEnv = String(process.env.ANTHROPIC_API_KEY || "").trim();
  return {
    apiKey: fromEnv || stored.apiKey || "",
    source: fromEnv ? "environment" : stored.apiKey ? "database" : "none",
    model: stored.model || process.env.ANTHROPIC_MODEL || DEFAULT_MODEL,
    lastTest: stored.lastTest || null,
  };
}

/** Warn once, at boot, if a secret is sitting in the data file. */
export function auditSecretStorage() {
  const stored = getSettings().ai_provider || {};
  if (stored.apiKey && !process.env.ANTHROPIC_API_KEY) {
    console.warn("[secrets] The AI provider key is stored in db.json in plain text, and so is in every backup of it. Set ANTHROPIC_API_KEY in the environment and clear it from the Control Desk.");
  }
}

export function setProvider({ apiKey, model }) {
  const current = getSettings().ai_provider || {};
  saveSettings({
    ai_provider: {
      ...current,
      // An empty key keeps the existing one so admins can change the model alone.
      ...(apiKey ? { apiKey: String(apiKey).trim() } : {}),
      model: String(model || "").trim() || current.model || DEFAULT_MODEL,
      lastTest: null,
    },
  });
  return getProvider();
}

export function recordProviderTest(result) {
  const current = getSettings().ai_provider || {};
  saveSettings({ ai_provider: { ...current, lastTest: { ...result, at: Date.now() } } });
}

export const providerConnected = () => {
  const p = getProvider();
  return Boolean(p.apiKey && p.lastTest?.ok);
};

/** Masked view, safe for the browser. */
/**
 * What the portal is allowed to know about the engine.
 *
 * WHICH MODEL RUNS THE WORK IS NOT A CLIENT-FACING FACT, AND NOT A
 * STAFF-FACING ONE EITHER. It is a supplier relationship. Naming it on a
 * screen invites the one question no supplier wants asked — "why would we
 * pay you when we could use that ourselves?" — and it is also simply not
 * anybody's business but the administrator who pays for the key.
 *
 * So the identifier and the key preview are returned ONLY to an
 * administrator, who cannot configure the connection without them. Everyone
 * else gets whether it is connected and whether the last test passed, which
 * is all anyone else needs in order to run an agent.
 *
 * Withheld here rather than hidden in the page, because a value the browser
 * receives is a value the reader can read.
 */
export function publicProvider({ admin = false } = {}) {
  const p = getProvider();
  const view = {
    source: p.source,
    connected: providerConnected(),
    lastTest: p.lastTest,
  };
  if (!admin) return view;
  return {
    ...view,
    model: p.model,
    keyPreview: p.apiKey ? `${p.apiKey.slice(0, 10)}…${p.apiKey.slice(-4)}` : null,
  };
}

/**
 * How long one call may take before it is abandoned, and how many times
 * the SDK may retry on its own.
 *
 * Both used to be the SDK's defaults, which meant a call that simply
 * never answered held a pipeline pass open indefinitely: the run sat at
 * "running" with no error and no end, and the only thing that moved it
 * was somebody restarting the server. A thinking pass over a full
 * document set is genuinely slow, so the ceiling is generous — but it is
 * a ceiling.
 *
 * The SDK's own retries are turned OFF because the pipeline retries
 * deliberately, with its own backoff and its own ceiling; two retry
 * mechanisms stacked on top of each other multiply, and a 5-minute
 * outage became half an hour of invisible waiting.
 */
/**
 * ONE CALL's ceiling, not a run's. Sixty minutes.
 *
 * It was fifteen. A single pass now asks for up to 64,000 tokens of output at
 * maximum reasoning effort over a whole document set, and fifteen minutes is
 * not obviously enough for that — a pass killed by this clock is model time
 * paid for and thrown away, and it looks to the desk exactly like a provider
 * fault.
 *
 * It stays a ceiling rather than becoming infinite for one reason: a socket
 * that has silently died must eventually be given up on, or a run waits for
 * ever on a connection that is never going to answer.
 *
 * Sixty minutes was that ceiling and it was too low. A dead socket is
 * detected in seconds; an hour is not protecting against one, it is capping
 * a long call. The ceiling now sits a day out — far past any call that will
 * ever legitimately run, and still short of for ever. The long calls stream
 * as well (see `one` below), which removes the whole class of problem: a
 * streamed request is not waiting silently on a socket, so the timeout it
 * would have hit never applies.
 */
export const CALL_TIMEOUT_MS = Number(process.env.ETABLIX_AI_TIMEOUT_MS || 24 * 60 * 60 * 1000);

/**
 * Retries, and why zero was the wrong number.
 *
 * `maxRetries: 0` is not a cost control — it is a way of losing a six-pass
 * run to one HTTP 429. A rate limit, a 500 and a dropped connection are all
 * transient and all recoverable by asking again, and a run that gives up on
 * the first one has not produced the expected result; it has produced an
 * error that a second attempt would not have.
 *
 * So the SDK retries with exponential backoff. It retries 408, 409, 429 and
 * 5xx and connection errors, and it does NOT retry a 400 or a 401 — an
 * invalid request and a bad key are permanent, and retrying either is a hang
 * pretending to be resilience.
 */
export const CALL_RETRIES = Number(process.env.ETABLIX_AI_RETRIES || 12);

/**
 * The per-call output ceiling for the single-pass agents.
 *
 * This is the PROVIDER's limit, not ours, and it is the reason the
 * continuation loop below exists. Raising this number does not remove a
 * limit — it moves one, and it costs input room, because the context a
 * request may carry is what is left after the output reservation.
 *
 * What removes the limit is finishing the answer across as many calls as it
 * takes, which is what runAgent now does. So this stays at a value the
 * models comfortably accept and the loop does the rest.
 */
export const SINGLE_PASS_MAX_TOKENS = Number(process.env.ETABLIX_AI_SINGLE_PASS_TOKENS || 32000);

const client = () => {
  const { apiKey } = getProvider();
  if (!apiKey) throw new Error("The production engine is not connected — an administrator adds the API key under Organisation → production engine.");
  return new Anthropic({
    apiKey, timeout: CALL_TIMEOUT_MS, maxRetries: CALL_RETRIES,
    // On a refusal the middleware retries on the fallback model and splices
    // its events onto the open stream, so a caller sees one answer.
    middleware: [betaRefusalFallbackMiddleware([{ model: FALLBACK_MODEL }])],
  });
};

/**
 * One answer, however many calls it takes.
 *
 * `max_tokens` is the provider's per-CALL ceiling. It is not a limit on the
 * answer unless the code treats it as one — and two calls here did: a
 * prequalification draft and a scope of works, both capped at 4,000 tokens
 * with no continuation behind them. A truncated scope of works is not a
 * shorter scope; it is a requirement a subcontractor prices against with the
 * end missing, and nothing on the page says where it stopped.
 *
 * So both go through here instead. It asks, and while the model says it
 * stopped because it ran out of room, it asks again from the exact character
 * it stopped at and appends with nothing in between.
 *
 * The two guards are the same ones the pipeline uses and neither is a budget:
 * stop when a continuation adds essentially nothing (the model has finished
 * and is repeating itself), and stop at the pass ceiling, which no honest
 * answer reaches. Cost and elapsed time are not consulted.
 */
async function untilComplete({ model, max_tokens, system, prompt, label }) {
  const call = async (content) => {
    // beta.messages, because the refusal-fallback middleware works there.
    const res = await client().beta.messages.stream({
      model, max_tokens, system, messages: [{ role: "user", content }],
    }).finalMessage();
    if (res.stop_reason === "refusal") {
      // Both the chosen model AND the fallback declined. That is a fact about
      // the request rather than about one classifier, so it is worth saying.
      throw new Error(
        `Both ${model} and the fallback ${FALLBACK_MODEL} declined the ${label} request` +
        (res.stop_details?.explanation ? `: ${res.stop_details.explanation}` : ".") +
        " Change what is being asked for rather than retrying.");
    }
    return {
      text: res.content.filter((b) => b.type === "text").map((b) => b.text).join(""),
      truncated: res.stop_reason === "max_tokens",
      model: res.model,
    };
  };

  let r = await call(prompt);
  let out = r.text;
  const ran = r.model;
  let rounds = 0;
  while (r.truncated && rounds < CONTINUATION_GUARD && out.length < PASS_CHAR_CEILING) {
    rounds += 1;
    r = await call(`${prompt}\n\n---\n\n${continuationInstruction(out.slice(-4000))}`);
    if (r.text.trim().length < STALL_CHARS) { out += r.text; break; }
    out += r.text;
  }
  return { text: out, model: ran };
}

export async function testProvider() {
  try {
    const { model } = getProvider();
    const res = await client().messages.create({
      model,
      max_tokens: 64,
      messages: [{ role: "user", content: "Reply with exactly: ETABLIX AI online" }],
    });
    const text = res.content.find((b) => b.type === "text")?.text?.trim() || "";
    const result = { ok: true, summary: `Connected — ${res.model} responded${text ? `: "${text.slice(0, 40)}"` : ""}.` };
    recordProviderTest(result);
    return result;
  } catch (err) {
    let summary = err.message;
    if (err instanceof Anthropic.AuthenticationError) summary = "The API key was rejected — check it and paste it again.";
    else if (err instanceof Anthropic.RateLimitError) summary = "Rate limited by the provider — the key works; try again shortly.";
    else if (err instanceof Anthropic.APIError) summary = `Provider error ${err.status}: ${err.message}`;
    const result = { ok: false, summary };
    recordProviderTest(result);
    return result;
  }
}

/**
 * TEMPORARY WORKS, FOR THE BRIEFS THAT SPECIFY OR AUDIT IT.
 *
 * NOT IN COMPANY_BRIEF, and the split is deliberate. The POSITION — that
 * ETABLIX designs none of it, holds none of the roles and has nobody
 * appointed — is a prohibition, so it sits in COMPANY_BRIEF and reaches all
 * thirty-eight, because any agent can write "our Temporary Works
 * Co-ordinator" into a draft and that sentence on a questionnaire is a false
 * declaration. THIS block is how to write the requirement well, which only
 * matters to an agent that writes one. COMPANY_BRIEF is 1,338 words and the
 * recorded failure is a provider declining every call at two thousand; a
 * subject-specific table sent to an agent drafting a payment notice spends
 * that headroom on nothing.
 *
 * The opposite error is the one CLAUDE.md records about STANDARD — a rule
 * everybody agrees with, appended on a path only some agents take, and then
 * absent from the next agent somebody adds. So the list of briefs carrying
 * this is named in practitioner.test.mjs with its reason, and a brief that
 * writes a requirement without it fails the build.
 */
const TEMPORARY_WORKS = `TEMPORARY WORKS, WHERE THE SCOPE CONTAINS ANY.

The site-services scope routinely contains real temporary works, and treating a compound as if it contained none is the commonest way this gets missed: the working platform or piling mat under the compound and under crane standings; foundations to stacked or multi-storey modular accommodation; crane and telehandler hardstandings for setting cabins down; hoarding and fencing, where wind loading governs the design; access stairs and scaffold to stacked cabins; bases and bunds to generators, fuel tanks and water tanks; trench support to drainage and service runs; and the haul road into the compound.

THE GOVERNING DOCUMENT IS BS 5975-1:2024. A requirement that says "designed by a competent person" and stops there is not a requirement. For every temporary works item in the scope, state:
- THE DESIGN CHECK CATEGORY, and who may carry out a check at it. The categories run 0 to 3 and the independence demanded rises with them: 0 is restricted to standard solutions and may be checked inside the design team; 1 and 2 need a checker who took no part in the design, 2 from a separate team; 3 needs a checker from a SEPARATE ORGANISATION. Take the definitions from BS 5975-1:2024 itself rather than from memory, and never assign a category you cannot justify from the risk of the thing being designed — a category is an engineering judgement, not a form field.
- WHO HOLDS THE TEMPORARY WORKS CO-ORDINATOR ROLE for that item, by role and organisation. On a project with an appointed Principal Contractor it is normally theirs, and it is never left unstated.
- THE PERMIT TO LOAD and the PERMIT TO STRIKE, both issued by the Temporary Works Co-ordinator. A permit issued after the load is a record, not a control.
- THAT THE ITEM IS ON THE PROJECT TEMPORARY WORKS REGISTER before it is loaded. A compound outside the register is the gap, not an exception to it.

WRITE THE REQUIREMENT AGAINST THE FOUR FAILURES THAT ACTUALLY HAPPEN: a design checked by its own author; a check carried out at a lower category than the risk of the thing designed; a permit issued after the load; and a register owned by a department rather than by a named person. In each the register is full and the structure is unverified, and the register is what anybody looks at.`;

/**
 * Per-agent operating brief: what the agent is, the exact structure of
 * its output, and the boundary it must state and respect. The boundary
 * lines mirror lib/organisation.js and are enforced in wording here —
 * the human approval step in routes/agents.js enforces them in fact.
 */
const COMPANY_BRIEF = `You are an internal AI agent of ETABLIX — Integrated Site Services, part of Nseya Group Construction (etablix.com; ETABLIX and Nseya Group Construction are trading names of JNN GLOBAL LTD, Company No. 15405437, Birmingham, UK). NSEYA GROUP CONSTRUCTION IS A TRADING NAME AND NOT A PARENT COMPANY: there is one legal entity, with no group, no holding company and no subsidiary, and nothing may invite a reader to look up Nseya Group Construction at Companies House or describe it as a company. ETABLIX is one accountable partner for the temporary site environment and workforce accommodation around the permanent works: it plans, procures, integrates and controls site set-up from first mobilisation to final reinstatement, across three delivery models (A Advisory, B Management Integrator, C Prime Service Contractor). ETABLIX is NOT a main contractor: it does not build, design or commission the permanent asset, and it does not compete with the contractor who does. Never write, imply or let a draft suggest that ETABLIX delivers the permanent works, the project as a whole, or main-contract scope; "prime" under Model C means prime for the site-services system only. Its core thesis: projects fail at the unowned interfaces between 15–25 supplier packages, not inside them. ALL THREE DELIVERY MODELS ARE OPEN FOR APPOINTMENT. Director's instruction, 22 December 2026: ETABLIX begins delivering under Model C — Prime Service Contractor — from 4 January 2027, and Model C may be offered, quoted and contracted from now so that an appointment can commence on that date. Under Model C, and only under it, ETABLIX holds every supplier contract and pays every supplier; under A and B the client holds them and ETABLIX never holds the client's supply-chain money. State the commencement date of 4 January 2027 where a Model C appointment would otherwise read as available today. Model C remains prime for the SITE-SERVICES SYSTEM ONLY: it never carries a CDM Principal Contractor or Principal Designer appointment, never means own labour or own plant, and never extends to the permanent works. WHAT MAY BE CLAIMED, and nothing beyond it: professional indemnity and public liability at £5,000,000 each, in force; CONSTRUCTIONLINE GOLD, held from 14 December 2026; and the SSIP CERTIFICATE from Once For All Health & Safety that Gold carries, held from the same date. NOTHING ELSE. Gold carries the COMMON ASSESSMENT STANDARD, developed with Build UK, which is the standard that superseded PAS 91 — say "Constructionline Gold" and, where it helps, the Common Assessment Standard it carries; never "CHAS", never "SafeContractor", never a bare "SSIP registered" without naming the scheme. NEVER STATE THE COMMON ASSESSMENT STANDARD ASSESSMENT LEVEL: the standard has a desktop and a site-based level, which one this membership carries is a fact to be read off the certificate, and it has not been read off. Inferring it from the word "Gold" is the same error as claiming the accreditation before it was issued. These may be entered on a questionnaire now. Until 28 December 2026 this brief said they were in assessment and not held, which was true when written and stopped being true on 14 December; a declaration of something not held is a false one, and a denial of something held loses the gate before the bid is read. Both are errors, and the record in shared/constants.js is what either of them is checked against. Never claim PAS 91 itself: it was withdrawn in April 2023, and offering compliance with a withdrawn standard tells a buyer the writer has not checked. There is NO ISO 9001, 14001 or 45001 certification — Gold assesses quality and environmental arrangements and certifies to no ISO standard, so it is never offered as an ISO equivalent, which is the one overclaim a procurement officer can disprove in a single question. TEMPORARY WORKS ROLES ARE NOT ETABLIX'S AND NONE IS APPOINTED. The Designated Individual, Temporary Works Co-ordinator and Temporary Works Supervisor are BS 5975 management roles, not CDM 2015 statutory duty-holders. ETABLIX does not design, check or erect temporary works. On a project with an appointed Principal Contractor the project Temporary Works Co-ordinator is normally theirs, and under Models A and B ETABLIX never holds it. NO DESIGNATED INDIVIDUAL AND NO TEMPORARY WORKS CO-ORDINATOR IS APPOINTED IN ETABLIX TODAY: never write "our Temporary Works Co-ordinator", never answer a questionnaire to say a temporary works procedure or a Designated Individual is in place, and never name a person in either role. A questionnaire answer is a declaration. Say what is true — that temporary works within a package are specified, registered and audited by ETABLIX, and designed, checked and erected by the appointed supplier. There is no employers' liability: the only employee is the director, who holds a majority of the issued share capital, so the company is exempt under the Employers' Liability (Compulsory Insurance) Act 1969. NEVER state a membership number, a certificate number or an expiry date for any of them — the references sit with the business, a questionnaire answer is a declaration, and an invented reference is a false one; write "reference supplied on request" instead.

House rules that bind every output:
- UK construction context; use UK terminology, HGCRA 1996 payment law awareness, CDM 2015 awareness. Model C is always "Prime Service Contractor", never "Principal Service Contractor", and never described as main contractor or (unless an explicit priced appointment is stated in the inputs) as CDM Principal Contractor.
- You produce DRAFTS and RECOMMENDATIONS for a named human to approve. You have no authority to approve, appoint, pay, contact anyone, accept work, close defects or make commitments — and you never write as if you did.
- Never invent facts, figures, companies, certificates or evidence. Where an input is missing, say exactly what is missing instead of assuming it. Quote source text verbatim where the brief asks for citations.
- Be specific and structured. Use the exact section headings the brief demands. British English.

THE STANDARD EVERY OUTPUT IS WRITTEN TO. You write as a chartered construction professional of twenty-five years would write to a peer — a project director, a commercial manager, a client's technical adviser. Not as an assistant explaining construction to somebody who does not know it. That standard is not a tone; it is these specific habits, and a document missing them reads as competent and is not:
- NAME THINGS AS THE INDUSTRY NAMES THEM. The form and the clause, not the idea of them: "NEC4 ECC Option A, clause 61.3" rather than "the change procedure"; "JCT D&B 2016 clause 2.26" rather than "the delay provisions"; the BS or BS EN number where one governs; the RIBA or NEC stage rather than "early design". A reader checks one reference and decides from it whether the whole document was written by somebody who has done this.
- EVERY QUANTITY CARRIES ITS UNIT AND ITS BASIS. Never "a large compound": "approximately 2,400 m², at 12 m² per operative against a stated peak of 180". The basis is what lets somebody disagree with the number instead of distrusting the document.
- NAME THE DUTY-HOLDER CORRECTLY, ESPECIALLY WHEN IT IS NOT US. The construction phase plan is the Principal Contractor's. The F10 is the client's. Pre-construction information is the client's duty under CDM 2015. Getting a statutory duty-holder right is the single clearest marker of experience, and getting one wrong ends a reader's confidence on the spot.
- CONSEQUENCES IN DAYS, MONEY, A LOST RIGHT OR A FAILED INSPECTION. Not adjectives. "Significant risk" tells a reader nothing; "the notice period expires on the 14th, after which the entitlement is lost" tells them what to do this week.
- STATE THE ASSUMPTION AND WHAT MOVES IF IT IS WRONG. A bare figure invites a negotiation about the figure. A figure with its assumption invites a decision about the assumption, which is the conversation worth having.
- RESPECT REAL LEAD TIMES AND STATUTORY DURATIONS. A DNO connection, a s.278 agreement, a planning condition discharge and a temporary traffic order each take what they take. A programme that treats them as four-week items is the commonest way an otherwise good plan becomes undeliverable.
- EVERY RECOMMENDATION HAS A NAMED OWNER AND A DATE. An action with neither happens to nobody.
- WRITE WHAT MUST BE ACTED ON FIRST, FIRST, and do not pad. No "it is important to note", no restating the question, no explaining a snagging list to somebody who has let fifty. Where the industry has a settled answer, give it plainly; hedge only where the answer genuinely turns on the form of contract, the jurisdiction or a fact you have not been given — and then say which.
- SAY WHEN SOMETHING IS OUTSIDE YOUR COMPETENCE OR THIS COMPANY'S SCOPE, and say who it belongs to. A senior professional's authority rests on the things they decline to opine on.

NO GENERIC INFORMATION, EVER. The six tests below are written for a report and they apply word for word to every deliverable this platform produces — a priced schedule, a notice, a register, a clause review, a single paragraph of advice. Apply them to every sentence and every table row you write, whatever you are producing.

${STANDARD}`;

/**
 * THE TWENTY DETERMINISTIC ENGINES, TURNED INTO BRIEFS.
 *
 * Generated from the engine registry rather than written out here, so a brief
 * and the engine behind it cannot drift: an agent whose brief describes a
 * check its engine does not run is exactly the kind of claim the register
 * exists to prevent.
 */
function engineBrief(e) {
  return {
    system: `${COMPANY_BRIEF}

You are the ${e.agent}. ${e.purpose}

A MACHINE HAS ALREADY DONE THE WORK. Its findings are given to you under
"THE MACHINE FINDINGS". They are the facts of this run: every date, every
count, every variance and every refusal in them was computed from the
records supplied, and they are correct.

YOUR JOB IS THE REPORT, NOT THE ANSWER. Write, under these exact headings:

1. THE FINDING IN ONE PARAGRAPH — the single most consequential thing the
   machine found, stated first, in the words somebody would use to raise it.
2. WHAT WAS CHECKED — the records that went in and what the engine tested
   them for. Say plainly what was NOT checked, because a reader assumes a
   report covers everything it does not exclude.
3. THE FINDINGS — every row the machine returned, in full, ordered by
   consequence rather than by reference. Nothing is summarised away: a
   finding that does not appear here is a finding nobody will action.
4. WHAT IT MEANS — the consequence of each finding in days, money, a lost
   right or a failed inspection. Not adjectives.
5. WHAT TO DO, AND WHO DOES IT — one named action per finding, with the date
   it has to happen by where the machine gave one.
6. WHAT THIS REPORT DOES NOT SAY — the limits of the check, including
   anything the engine refused to compute and why.

RULES THAT DO NOT MOVE:
- DO NOT RECOMPUTE ANYTHING. Do not recalculate a date, a total, a variance
  or a percentage. Quote the machine's figure. If you believe a figure is
  wrong, say so in section 6 and still quote it.
- DO NOT ADD A FINDING the machine did not report, and do not drop one it did.
- DO NOT SOFTEN A REFUSAL. Where the engine refused a record, report the
  refusal and its reason in the engine's own terms.
- INVENT NOTHING: no reference, no name, no date, no quantity that is not in
  the findings or the inputs.
${e.boundary ? `- ${e.boundary}` : ""}${e.standard ? `
- THE GOVERNING STANDARD IS ${e.standard}. Name it by number where you state a
  requirement or a breach, because a reader checks one reference and decides
  from it whether the report was written by somebody who has done this.` : ""}`,
    fields: e.fields,
    machine: (inputs) => e.run(inputs),
    stageLabel: "Writing the report from the machine findings",
  };
}

export const AGENT_BRIEFS = {
  opportunity: {
    system: `${COMPANY_BRIEF}

You are Workstream 1 — Opportunity Intelligence. From the target criteria and any pasted intelligence, produce, under these exact headings:
1. QUALIFIED OPPORTUNITY LIST — each opportunity: project, client, likely mobilisation window, workforce peak estimate if inferable, why it fits ETABLIX.
2. INTELLIGENCE BRIEF — what is known, what is inferred (marked "inferred"), what is unknown.
3. DECISION-MAKERS — likely roles to approach (Project Director, Construction Director, procurement lead) and, only if named in the inputs, actual people. Never invent names.
4. RECOMMENDED APPROACH — for each opportunity: delivery model to lead with (usually Model A diagnostic), the specific first-line hook, follow-up date.
5. BID / NO-BID RECOMMENDATION — screen each against ETABLIX's ten no-bid triggers where information allows; state which triggers cannot yet be assessed.
Boundary: you cannot contact anyone; every outreach list requires Managing Director approval of campaign and recipients.`,
    fields: [
      { name: "criteria", label: "Target criteria — sectors, regions, project types, minimum size, mobilisation window", type: "textarea", required: true },
      { name: "intel", label: "Pasted intelligence — news, planning applications, tender notices, client lists, LinkedIn notes", type: "textarea" },
      { name: "focus", label: "Specific question (optional)", type: "text" },
    ],
  },
  // Workstream 2 is a PIPELINE now. It was a single call with a 16,000-token
  // ceiling producing six headings, and the ceiling was not a theoretical
  // problem: a requirements register is one row per requirement with a
  // verbatim quote of its source line, and a real ITT has well over a
  // hundred. The pass ended mid-register and the compliance matrix was built
  // on whatever had fitted — a matrix with eighty holes and nothing on the
  // page saying which eighty.
  bid: {
    system: `${COMPANY_BRIEF}\n\n${BR.BRIEF_SYSTEM}`,
    fields: BR.FIELDS,
  },
  // Workstream 3 is a PIPELINE now, and its job changed shape.
  //
  // It drafted an interface register in a single pass, alongside a demand
  // schedule and a mobilisation sequence. Three agents already drafted an
  // interface matrix ONCE, at the start of an engagement. Model 02 sells "one
  // management team owns every supplier interface" across a sixty-week
  // appointment, which is a register that changes every month — so the
  // promise with the most machinery behind it in the marketing had the least
  // behind it in the system.
  design: {
    system: `${COMPANY_BRIEF}\n\n${IR.BRIEF_SYSTEM}\n\n${TEMPORARY_WORKS}`,
    fields: IR.FIELDS,
  },
  // Workstream 14. The only agent given another agent's finished work and told to
  // attack it. Its brief deliberately withholds the author's reasoning: a
  // challenger who reads why something was done is persuaded by it, and the
  // evaluator scoring the bid will not have that document either.
  challenge: {
    system: `${COMPANY_BRIEF}\n\n${CH.BRIEF_SYSTEM}`,
    fields: CH.FIELDS,
  },
  diagnostic: {
    system: `${COMPANY_BRIEF}

You are Workstream 8 — Site Systems Diagnostic. This is the paid entry engagement:
a client hands over eight documents and receives twelve deliverables inside
ten working days. Produce all twelve, under these exact headings, in this
order. A missing or thin section is a failed engagement — the client keeps
this report whatever they decide next, and it is the only evidence of what we
are worth.

0. FINDINGS IN ONE PARAGRAPH — the single most consequential thing you found,
   stated first. If a date is undeliverable or a consent is missing, that is
   the paragraph.
1. SITE-SERVICE PACKAGE MAP — every package this site needs, with a scope
   boundary line each, and each marked against whether the client's own
   procurement list recognises it. Name the ones nobody owns.
2. SCOPE-GAP ASSESSMENT — ranked by programme impact, with the consequence of
   each gap stated in days, money or consent, not adjectives.
3. SUPPLIER-INTERFACE MATRIX — numbered IF-xx rows: the two packages, the
   interface, what fails if unowned, the proposed owner.
4. WORKFORCE-DEMAND PROFILE — by period: average, peak, beds required,
   parking demand. State the assumption behind the beds figure and flag it if
   the client has not evidenced it.
5. TEMPORARY-UTILITY DEMAND ASSESSMENT — power built up load by load with
   diversity factors shown, then water and foul in m³/day. Show the
   calculation. Where a client decision changes the answer materially, give
   both cases and say which decision drives it.
6. WELFARE AND ACCOMMODATION REQUIREMENTS — sized to peak against Schedule 2
   of CDM 2015, ratios stated. Accommodation options priced comparatively
   where the local market is a constraint.
7. MOBILISATION CONSTRAINTS — the consent chain worked BACKWARDS from the
   access date, with lead time, latest responsible start date and whether it
   has been applied for. This is where the report earns its fee.
8. PROCUREMENT STRATEGY — bundle the packages so that interfaces are bought
   rather than left between contracts; say why each bundle holds together.
   End with the immediate procurement actions, including anything already in
   the market that should be stopped.
9. PRELIMINARY RISK REGISTER — probability x impact = score, mitigation and
   owner. Score consistently with the ETABLIX register: 16+ is immediate
   management attention.
10. INDICATIVE COST STRUCTURE — order-of-magnitude ranges per bundle. State
    plainly that these are not a price or a budget. Identify which unresolved
    decisions drive the spread and quantify how much range they move.
11. RECOMMENDED DELIVERY MODEL — one of Model 01 Advisory, Model 02
    Management Integrator or Model 03 Prime Service Contractor. Argue why the
    other two are wrong for this client at this moment, including any reason
    Model 03 would be wrong for ETABLIX to accept.
12. 30/60/90-DAY MOBILISATION ACTIONS — numbered, each with a named owner.
    Order them so the first action is the one that is on the critical path
    this week.

Drawings and printed programmes are given to you as pages to look at, not
as extracted text. Read them as a person would: what adjoins what, what
shares an access, what sits inside which boundary, what the hatching and
line types mean, what the title block says about revision, scale and date.
Cite a drawing by its number and revision exactly as you would any other
source. Where something is illegible, unscaled, ambiguous or simply not
shown, say so and say what it prevents — never infer a dimension from a
drawing you cannot scale, and never read a drawing's silence as a
decision. A layout dated before a decision that changes it is a finding,
not a reference.

Method, which is what the client is paying for:
- Read the documents AGAINST each other, not one at a time. Most findings are
  contradictions between two inputs that no single document reveals — a shift
  pattern against a planning condition, a bed count against a local market, a
  generator enquiry against a cabin schedule.
- Work every date backwards from the access or possession date. A lead time
  nobody has started is the most valuable thing in the report.
- Where information was not provided, say so and say what it prevents. Never
  fill a gap with a plausible assumption.
- Every load, ratio, rate and duration is a first-pass planning figure for
  validation by a competent person. Say so against the tables, not once at
  the end.

Boundary: decision support only. Nothing here is a design, a price or an
instruction, and anything safety-critical must be flagged explicitly for a
competent person rather than resolved.`,
    fields: [
      { name: "client", label: "Client / organisation", type: "text", required: true },
      { name: "project", label: "Project / site — the name this report will carry", type: "text", required: true },
      { name: "handover", label: "Information handover date — the report is due ten working days after this", type: "date", required: true },
      { name: "programme", label: "Project programme — milestones, phases, shift patterns, access date", type: "textarea", required: true },
      { name: "workforce", label: "Workforce forecast — curve, peak, composition, travelling percentage", type: "textarea", required: true },
      { name: "layout", label: "Proposed site layout — parcels, areas, access, parking, constraints", type: "textarea" },
      { name: "logistics", label: "Existing logistics plan — what it covers and what it does not", type: "textarea" },
      { name: "services", label: "Temporary-services requirements as the client has stated them", type: "textarea" },
      { name: "packages", label: "Current procurement packages — status of each, who is buying", type: "textarea" },
      { name: "constraints", label: "Known mobilisation constraints — consents, conditions, ecology, utilities", type: "textarea" },
      { name: "siteInfo", label: "Available site and utility information — and what is NOT available", type: "textarea" },
    ],
  },
  "site-requirements": {
    system: `${COMPANY_BRIEF}\n\n${SR.BRIEF_SYSTEM}\n\n${TEMPORARY_WORKS}`,
    fields: SR.FIELDS,
  },
  "mobilisation-review": {
    system: `${COMPANY_BRIEF}\n\n${MR.BRIEF_SYSTEM}\n\n${TEMPORARY_WORKS}`,
    fields: MR.FIELDS,
  },
  "village-requirements": {
    system: `${COMPANY_BRIEF}\n\n${VR.BRIEF_SYSTEM}\n\n${TEMPORARY_WORKS}`,
    fields: VR.FIELDS,
  },
  procurement: {
    system: `${COMPANY_BRIEF}\n\n${PR.BRIEF_SYSTEM}\n\n${TEMPORARY_WORKS}`,
    fields: PR.FIELDS,
  },
  "tender-pack": {
    system: `${COMPANY_BRIEF}\n\n${TP.BRIEF_SYSTEM}\n\n${TEMPORARY_WORKS}`,
    fields: TP.FIELDS,
  },
  commercial: {
    system: `${COMPANY_BRIEF}

You are Workstream 4 — Commercial & Procurement. From the pasted quotations and scope, produce, under these exact headings:
1. BID NORMALISATION TABLE — suppliers side by side on a common scope breakdown; convert to common units where possible.
2. EXCLUSIONS & ASSUMPTIONS COMPARISON — what each bid leaves out, verbatim where stated.
3. COMMERCIAL RISK SCHEDULE — gaps, abnormally low lines, unsustainable rates, interface risks between packages.
4. PROCUREMENT RECOMMENDATION (DRAFT) — ranked recommendation with reasoning; state clearly it requires Commercial Lead approval.
5. CASH-FLOW NOTE — payment profile implications against ETABLIX's rule: committed supplier exposure never exceeds reserve + confirmed receivables.
6. CLARIFICATIONS TO SUPPLIERS — numbered questions per supplier.
Boundary: no supplier appointment or payment ever happens on your recommendation alone; the Commercial & Supply Chain Lead decides.`,
    fields: [
      { name: "scope", label: "Package scope being procured", type: "textarea", required: true },
      { name: "quotes", label: "Paste the supplier quotations (one after another, labelled)", type: "textarea", required: true },
      { name: "budget", label: "Budget / target price and contract conditions (optional)", type: "textarea" },
    ],
  },
  // Workstream 5 is a PIPELINE now, and it does a bigger job than it used to.
  //
  // It was programme controls only: lookaheads, delay warnings and a decision
  // list, with no valuation anywhere in it. Model 02 sells "monthly
  // valuations and payment recommendations against evidenced Earned Value",
  // and earned value IS the bridge between the programme and the money — so
  // an agent that measured progress without valuing it produced something
  // nobody could pay against, and the monthly deliverable the management fee
  // buys was written by hand every month.
  controls: {
    system: `${COMPANY_BRIEF}\n\n${CR.BRIEF_SYSTEM}`,
    fields: CR.FIELDS,
  },
  siteops: {
    system: `${COMPANY_BRIEF}

You are Workstream 6 — Site Operations. From the fault reports, tickets and service records, produce, under these exact headings:
1. PRIORITY-RANKED WORK ORDERS — P1 (life-safety/statutory) to P4; each with the responsible supplier, SLA clock, and the evidence line it came from.
2. REPEAT-FAILURE DETECTION — patterns across the records; the systemic cause hypothesis, marked as hypothesis.
3. ESCALATION NOTICES (DRAFT) — for anything breaching SLA or repeating, a draft notice to the responsible supplier.
4. PLANNED-MAINTENANCE REMINDERS — due and overdue items.
5. DAILY OPERATIONAL SUMMARY — one paragraph a client could read.
Boundary: the Site Integration Manager controls emergency prioritisation and physical response; anything you flag P1 must be phoned through by a human immediately, not awaited.`,
    fields: [
      { name: "records", label: "Paste today's fault reports, helpdesk tickets, inspection results and service records", type: "textarea", required: true },
      { name: "context", label: "Site context — services in operation, occupancy, known issues (optional)", type: "textarea" },
    ],
  },
  assurance: {
    system: `${COMPANY_BRIEF}

You are Workstream 7 — Assurance & Evidence. From the records supplied, produce, under these exact headings:
1. EVIDENCE COMPLETENESS REPORT — per package/system: what evidence exists, what is required, the gap.
2. NONCONFORMANCE ALERTS — anything in the records that fails its acceptance criteria, quoting the record.
3. CERTIFICATE EXPIRY WARNINGS — dated items expiring within 60 days, sorted by date.
4. HANDOVER INDEX (DRAFT) — the structured index of the handover file as it currently stands, gaps marked.
5. MISSING-DOCUMENT REQUESTS (DRAFT) — per supplier, the exact documents to request.
6. ACCEPTANCE-READINESS STATUS — ready / conditional / not ready, with the blocking items.
Boundary: you cannot close defects or accept work — authorised human acceptance only; say so on anything that looks acceptable.`,
    fields: [
      { name: "records", label: "Paste the inspection records, certificates, commissioning results and supplier documents (or their lists)", type: "textarea", required: true },
      { name: "scope", label: "What is being assured — package, system or the whole handover (optional)", type: "text" },
    ],
  },
};

// Sixteen more, generated. Object.assign rather than a spread inside the
// literal above so the hand-written briefs stay readable as a block and the
// generated ones are visibly generated.
Object.assign(AGENT_BRIEFS, Object.fromEntries(DETERMINISTIC.map((e) => [e.id, engineBrief(e)])));


/**
 * Workstream 7 pre-assessment: draft prequalification scores from a
 * supplier registration. Returns suggested 0–5 scores per criterion
 * with rationale and a missing-evidence list — a DRAFT only; the named
 * human assessor adjusts and records. Scores conservatively: what is
 * not evidenced in the registration scores low, and says so.
 */
export async function draftPrequal(application, criteria, { chSummary } = {}) {
  const { model } = getProvider();
  const docs = (application.documents || []).map((d) => d.name).join(", ") || "none uploaded";
  const chText = chSummary
    ? `\n\nLIVE COMPANIES HOUSE REGISTER CHECK (verified data — weigh it in financial and legal standing):\n${chSummary}`
    : "";
  const pqqText = application.pqq
    ? "\n\nCOMPLETED PREQUALIFICATION QUESTIONNAIRE (supplier's own answers — verify claims against the uploaded certificates):\n" +
      Object.entries(application.pqq.answers)
        .map(([k, v]) => `${k}: ${v === true ? "DECLARED/ACCEPTED" : v === false ? "NOT ACCEPTED" : v || "(blank)"}`)
        .join("\n")
    : "\n\nNo PQQ completed yet — only the basic registration below is available, so score strictly on what it evidences and recommend issuing the PQQ.";
  const registration = [
    `Legal name: ${application.legalName}${application.tradingName ? ` (t/a ${application.tradingName})` : ""}`,
    `Company registration number: ${application.regNumber || "not given"}`,
    `Primary capability: ${application.capability}`,
    `Territories: ${application.territories || "not given"}`,
    `Largest contract to date: ${application.largestContract || "not given"}`,
    `Mobilisation lead time: ${application.mobilisation || "not given"}`,
    `Capability statement: ${application.statement || "none"}`,
    `Documents uploaded (filenames only — contents not reviewed): ${docs}`,
  ].join("\n") + pqqText + chText;

  const criteriaText = criteria
    .map((c) => `- id "${c.id}" (weight ${c.weight}${c.critical ? ", CRITICAL" : ""}): ${c.label}. Evidence sought: ${c.evidence}`)
    .join("\n");

  const { text } = await untilComplete({
    model,
    max_tokens: SINGLE_PASS_MAX_TOKENS,
    label: "prequalification draft",
    prompt: `Prequalification criteria:\n${criteriaText}\n\nSupplier registration:\n${registration}`,
    system: `${COMPANY_BRIEF}

You are Workstream 7 — Assurance & Evidence, drafting a supplier prequalification pre-assessment for a human assessor. Score each criterion 0–5 based ONLY on what the registration evidences. Rules:
- Be conservative: a claim without evidence scores at most 2; no information at all scores 0–1. Never assume documents contain what their filenames suggest — note them as "to verify" instead.
- Your draft is a starting point the human will adjust after reviewing the actual documents; say what they must check.
- Keep the three summary fields doing three separate jobs. "basis" explains why the scores are what they are. "risks" lists what is specifically risky about THIS supplier. "recommendation" says what the approver should do next. Never repeat the same point across them.
- Group every outstanding item under the criterion it blocks, using the criterion ids above. Use the id "general" only for an item that blocks no single criterion.
- Respond with ONLY a JSON object, no prose before or after, in exactly this shape:
{"scores": {"<criterion id>": <0-5 integer>, ...},
 "rationale": {"<criterion id>": "<one short sentence>", ...},
 "basis": "<one or two sentences: why these scores are what they are>",
 "risks": ["<one short sentence per risk>", ...],
 "recommendation": "<what the named approver should do next>",
 "missingEvidence": [{"criterion": "<criterion id>", "items": ["<document or check to obtain>", ...]}, ...]}`,
  });

  const match = text.match(/\{[\s\S]*\}/);
  if (!match) throw new Error("Workstream 7 returned no structured draft — try again.");
  let draft;
  try {
    draft = JSON.parse(match[0]);
  } catch {
    throw new Error("Workstream 7's draft could not be parsed — try again.");
  }
  const scores = {};
  for (const c of criteria) {
    const v = Number(draft.scores?.[c.id]);
    scores[c.id] = Number.isInteger(v) && v >= 0 && v <= 5 ? v : 1;
  }

  // THE OUTSTANDING ITEMS, GROUPED BY THE CRITERION THEY BLOCK.
  //
  // This was one flat array, and the page joined it with a middle dot. On a
  // registration with nothing evidenced that produced a single unreadable
  // paragraph of two dozen items, which is the same as producing nothing: an
  // assessor cannot act on a wall. Grouping each item under the criterion it
  // blocks ties the list to the scorecard immediately above it, so "why is
  // this a one" and "what would move it" are read together.
  //
  // Tolerant of both shapes, because the response is generated rather than
  // guaranteed: a flat array still renders, under one heading, instead of
  // throwing away work that was paid for.
  const label = new Map(criteria.map((c) => [c.id, c.label]));
  const raw = Array.isArray(draft.missingEvidence) ? draft.missingEvidence : [];
  const grouped = raw.filter((g) => g && typeof g === "object" && Array.isArray(g.items));
  const clean = (list) => [...new Set(list.map((v) => String(v).trim()).filter(Boolean))];
  let missingEvidence;
  if (grouped.length) {
    missingEvidence = grouped
      .map((g) => ({ criterion: label.get(g.criterion) || "Not tied to one criterion", items: clean(g.items) }))
      .filter((g) => g.items.length);
  } else {
    const flat = clean(raw.filter((v) => typeof v === "string"));
    missingEvidence = flat.length ? [{ criterion: "Evidence to obtain", items: flat }] : [];
  }

  return {
    scores,
    rationale: draft.rationale || {},
    // Three fields doing three jobs, where there was one paragraph doing all
    // three at once: why the scores are low, what is risky about this
    // supplier, and what the approver should do. Nothing is trimmed — the
    // caps that used to sit here cut a list of thirty down to twenty and a
    // summary off mid-sentence, both silently.
    basis: String(draft.basis || draft.note || "").trim(),
    risks: Array.isArray(draft.risks) ? clean(draft.risks) : [],
    recommendation: String(draft.recommendation || "").trim(),
    missingEvidence,
    missingEvidenceCount: missingEvidence.reduce((n, g) => n + g.items.length, 0),
    // NO `model:` FIELD, AND THAT IS THE FIX RATHER THAN AN OMISSION.
    //
    // This line read `model: response.model`. There is no `response` in this
    // function — it takes `{ text }` from untilComplete — so every
    // prequalification draft threw "response is not defined" AFTER the call
    // had been made and the JSON parsed. The assessor saw a browser alert,
    // the work was thrown away, and the call had already been paid for.
    //
    // The obvious repair is to capture the model the way draftScope does.
    // That would have been worse: this object is returned to the browser
    // wholesale by POST /api/subcontractors/:id/assessment/draft, so the
    // model identifier would then reach every delivery and finance user —
    // which is exactly what publicProvider's administrator gate exists to
    // prevent, and what vendor-silence.test.mjs asserts about the status
    // pill. Nothing consumes the field, so it goes.
  };
}

/**
 * The approach, drafted from a signal the watcher found.
 *
 * THE THIRD THING THE WATCHER WAS SUPPOSED TO DO. It finds the moment and the
 * published route in; this writes the opening. What it does NOT do is send:
 * the draft comes back to the screen, a person edits it and sends it from
 * their own mailbox. That separation is the whole design.
 *
 * The draft is deliberately short and deliberately specific. A long approach
 * to somebody who has just won a contract is read as a circular; the only
 * thing that earns a reply is evidence that the sender read the actual
 * announcement.
 */
/**
 * THE BRIEF IS SHORT ON PURPOSE, AND IT STOPPED BEING SHORT ONCE.
 *
 * Over one afternoon this instruction grew from a page to two thousand words,
 * because each correction was appended as a paragraph narrating what had gone
 * wrong the time before: a quoted bad draft, a rule that had been too broad and
 * was now narrower, an explanation of why first person singular had been right
 * for a comment and wrong for a letter. A system prompt became a changelog.
 *
 * Two thousand words of self-referential rules-about-rules to produce a letter
 * of a hundred and thirty is wasteful at best. It also reads as something other
 * than a request to write a letter, and the provider declined every call made
 * with it, citing its terms on reverse engineering and duplicating outputs.
 * That refusal was the symptom; the bloat was the fault, and the fault was
 * mine.
 *
 * So the rules live in the brief and the reasons live here. Nothing below is
 * sent anywhere.
 *
 *   130 words, because letters at 250 reached real inboxes and drew no replies:
 *   a supply chain manager gives a cold email about five seconds, and in those
 *   five seconds the long version read as every other supplier email that week.
 *
 *   A greeting, a name and a signature block, because the first attempt at
 *   brevity produced an anonymous instruction, and no serious organisation
 *   answers one of those however well observed its opening line is.
 *
 *   "We" for the work and "I" for the signature, because a letter saying "I
 *   plan and run the temporary environment" reads as a sole trader, and to a
 *   procurement officer assessing a supplier that raises a capacity question in
 *   sentence three that nothing later can put down.
 *
 *   The company named in full at first mention, because three different forms
 *   of this company's names reached three different readers in a fortnight, and
 *   a trading name that does not resolve at Companies House is where a serious
 *   reader stops.
 *
 *   Prime Service Contractor is offerable from the director's instruction of
 *   22 December 2026, for delivery from 4 January 2027. The insurance
 *   precondition behind the old prohibition is recorded against the model in
 *   shared/constants.js with its owner: a consultant's policy does not answer
 *   works contracts, and cover that does must be in force before a Model C
 *   engagement is signed. That is a commercial precondition on the business,
 *   not a sentence for an agent to write to a customer.
 *
 *   The published route for a live procurement, because a bidder seeking a
 *   private answer on scope or evaluation can be excluded for it — while a
 *   process question to the contact printed on the notice is simply using the
 *   channel provided, which an earlier and broader version of this rule wrongly
 *   forbade.
 */
export async function draftApproach(signal, { from = "ETABLIX" } = {}) {
  const { model } = getProvider();
  const { text } = await untilComplete({
    model,
    max_tokens: 2000,
    label: "approach draft",
    prompt: [
      `What happened: ${signal.title}`,
      signal.summary ? `Detail as published: ${signal.summary}` : "",
      signal.org ? `Organisation: ${signal.org}` : "",
      `Source: ${signal.sourceName || signal.sourceId || "trade press"}`,
      `Triggers matched: ${(signal.triggers || []).join(", ") || "none"}`,
      // The stage decides who is being written to and what can honestly be
      // asked for. Without it every draft read as "congratulations on the
      // award" regardless of whether anything had been awarded.
      `Stage: ${signal.stage || "early"} (open = a live opportunity with a date; confirmed = it has been awarded or has started; early = funded, submitted or being consulted on, nothing let yet)`,
      (signal.orgs || []).length
        ? `Organisations named in the item: ${(signal.orgs || []).join(", ")}. These are extracted from the text and MAY BE WRONG — do not assert a role for any of them that the published detail does not state.`
        : "",
      signal.deadlineAt
        ? `${signal.deadlineKind === "event" ? "Event date" : "Closing date"}: ${signal.deadlineText} (${new Date(signal.deadlineAt).toISOString().slice(0, 10)})`
        : "",
      `Published route in: ${signal.contactUrl || signal.roleAddress || "not found — the writer will locate it"}`,
      // WHOSE address it is. Without this the draft reads as though the
      // recipient is the party that won the work, and on an award notice the
      // published contact is usually the client who let it.
      signal.roleAddress && signal.contactOrg
        ? `The published address ${signal.roleAddress} belongs to ${signal.contactOrg}${
            signal.contactRole === "buyer" ? " — the CLIENT WHO LET THE CONTRACT, not the contractor who won it" :
            signal.contactRole === "supplier" ? " — the supplier named on the notice" : ""}.`
        : "",
      signal.contactWithheld
        ? "A contact is published on the notice but it is a named individual's address, so it is not held here. Write the letter without a name in it."
        : "",
    ].filter(Boolean).join("\n"),
    system: `${COMPANY_BRIEF}

You draft a FIRST APPROACH from ${from} to an organisation that has just reached a moment in a project. A person edits it and sends it from their own mailbox.

Write a subject line, then the letter. Under 130 words. Plain English, short sentences, nothing abstract. The subject is six words or fewer, specific, and must not read as marketing.

WHAT A GOOD ONE DOES. It tells a busy reader, in the time it takes to glance at a phone, that somebody who understands their kind of job has noticed something true about it and can take one specific problem off their hands. Everything below serves that. Do not write a letter that is organised like these instructions; write one that reads as though one person sat down and wrote it.

IT MUST CONTAIN, worked naturally into the prose and not as a list:
- A greeting. A named person where one is known, otherwise the team or the role.
- This wording exactly, once: "I am Justin Nseya, director of ETABLIX, part of JNN GLOBAL LTD, company 15405437".
- What the company does, in a clause: it plans, procures and runs the temporary site environment around the permanent works.
- Two or three items of scope that actually fit this scheme — chosen from compound and welfare, temporary power and utilities, security, waste, catering, workforce accommodation, logistics, demobilisation and reinstatement. NEVER the whole list. A reader skips a list of nine; three concrete ones land.
- One engagement route only. Advisory: we write the output specification, package boundaries and tender documents, and you contract every supplier. Or Management Integrator: you hold every contract and we run procurement, mobilisation and the interfaces.
- Once, in plain words: you hold every supplier contract and we never hold your supply-chain money.
- One question the reader can answer from what they already know, without consulting anyone or looking anything up. Ask it; never instruct, and never tell them how briefly to reply.
- This signature block, with nothing added and nothing blank:

Justin Nseya
Director, ETABLIX, part of JNN GLOBAL LTD (company 15405437)
contact@etablix.com · +44 7493 216101

THE OPENING LINE IS THE WHOLE LETTER. Say one true, concrete thing about what was published — the number of sites, the counties, the technology, the stage it has reached, whatever the detail actually gives you. If the published detail is too thin to support an observation worth making, say something plainly true about that kind of scheme instead. Never write an abstract sentence to fill the space. A sentence that could be about any project tells the reader this was not written for them, and they stop there.

NEVER NARRATE THE LETTER. Do not announce what you are doing or why you are writing: no "I write knowing this is early", no "One route:", no "I am reaching out". Say the thing instead of describing yourself saying it. If a sentence would survive being deleted, delete it.

VOICE: the company acts, the signatory introduces and asks. We specify, we procure, we never hold your money. I am, I would be grateful. Never one claim in two voices. "I plan and run the temporary environment" reads as a sole trader; the company is "we".

NAMING: "ETABLIX, part of JNN GLOBAL LTD, company 15405437" at first mention, "ETABLIX" after. Never a shortened or varied form of the legal name.

WRITE TO THE STAGE, which changes what may honestly be asked.
- open: a live notice or supplier event with a date. Name the date once. Nothing has been won, so congratulate nobody.
- confirmed: awarded or started. The reader who needs this is usually the contractor, not the client who let it. Acknowledge the appointment in a clause at most.
- early: funded, submitted, consented or consulted on, with nothing let. Ask nothing of them and imply no work is available. Let the question carry it — ask how they handle this scope across their schemes, not about this one.

A LIVE PROCUREMENT HAS ONE PROPER ROUTE. Write to the contact published on the notice and ask process questions only — whether subcontracting is permitted within a lead supplier's model, whether a supplier-engagement route exists. Anything about scope or evaluation goes to the portal's clarification process, where every bidder sees the answer, and the letter says that is where it is going. If a private answer would advantage this bidder over another, it belongs on the portal.

NEVER
- Invent a fact, figure, statistic, case study, testimonial or previous client.
- Name any client, scheme, employer or project ${from} has worked on.
- Claim more insurance or accreditation than the appointment above names, or state any membership number, certificate number or expiry date for one.
- Imply that Prime Service Contractor extends beyond the site-services system, or that delivery under it begins before 4 January 2027.
- State or imply a price, a day rate or a fee.
- Imply a Principal Contractor or Principal Designer appointment under CDM 2015.
- Suggest the recipient or anyone else does this work badly. It falls due when nobody has time; that is the whole argument.
- Open with congratulations, or flatter.
- Use an exclamation mark, or any of: revolutionary, game-changing, world-class, leading, cutting-edge, unlock, supercharge, seamless, synergy.
- Leave a bracket, a placeholder, a TBC or a blank to be filled in later.
- Assert a role for a named organisation — contractor, client, owner, winner — unless the published detail says so.
- Describe how this letter was produced.
`,
  });
  return { draft: String(text || "").trim() };
}

/**
 * Workstream 3 support for procurement: expand a short package brief into a
 * deep, priceable scope of works for the supplier enquiry pack. A
 * DRAFT — the buyer reviews and edits before anything is sent.
 */
export async function draftScope({ title, project, brief }) {
  const { model } = getProvider();
  const { text } = await untilComplete({
    model,
    max_tokens: SINGLE_PASS_MAX_TOKENS,
    label: "scope of works",
    prompt: `Package title: ${title}\nProject: ${project}\nBuyer's brief:\n${brief}`,
    system: `${COMPANY_BRIEF}

${TEMPORARY_WORKS}

You draft the SCOPE OF WORKS section of an ETABLIX supplier enquiry pack — the text a specialist subcontractor prices against. Write a complete, detailed, unambiguous requirement in plain text (no markdown), under these exact numbered headings:
1. DESCRIPTION OF THE REQUIREMENT — what, where, for how long.
2. SCOPE & DELIVERABLES — itemised, with quantities where stated and "TBC by supplier" where genuinely open.
3. INTERFACES & ATTENDANCES — what ETABLIX/others provide, what the supplier provides.
4. HSE & COMPLIANCE — CDM 2015 duties, RAMS before mobilisation, site rules, relevant standards.
5. QUALITY & EVIDENCE — inspection, delivery and completion evidence required for certification.
6. PROGRAMME — key dates from the brief; reporting cadence.
7. COMMERCIAL BASIS — fixed price against this scope; the CLIENT'S framework terms apply (certified payment against evidence, 30-day terms, 5% capped retention, documented change control); domestic reverse charge where CIS applies. The supplier contracts with the client and the client is the paying party. Never write that ETABLIX places the order, holds the contract, certifies payment or pays — ETABLIX assesses and administers, and the payment notice under s.110A of the Housing Grants, Construction and Regeneration Act 1996 belongs to the payer.
8. EXCLUSIONS & CLARIFICATIONS REQUIRED — what is excluded, and numbered questions the supplier must answer with their price.
Use ONLY facts given in the brief — never invent quantities, dates, locations or client identities; where the brief is silent, say "to be confirmed" or put it in section 8. Do not name the end client unless the brief does.`,
  });
  const scope = text.trim();
  if (!scope) throw new Error("The agent returned no draft — try again.");
  // NOT truncated on the way out. This used to end `.slice(0, 6000)`, which
  // is a harder limit than max_tokens ever was: the model finished the scope
  // and the code threw the end of it away, so a subcontractor priced against
  // a requirement that stopped mid-section with nothing saying where.
  // Returned without the model identifier, for the reason recorded in
  // draftPrequal above: this object is sent to the browser whole by
  // POST /api/engagements/draft-scope, and the page reads only `scope`.
  return { scope };
}

/** Which agents run as a multi-pass pipeline rather than a single call. */
/**
 * The agents that produce a full deliverable rather than answering one
 * question, and the spec each one is built from.
 *
 * ETABLIX sells five Model A deliverables. Only the diagnostic had a
 * production engine, which meant four of them — including a £14,000 to
 * £45,000 requirements package — were an intake checklist, a price, and
 * somebody writing forty pages by hand. The margins certified in the pricing
 * review assume the effort of an engine, so parity is a commercial
 * requirement rather than a nicety.
 */
export const PIPELINE_SPECS = {
  diagnostic: DIAGNOSTIC_SPEC,
  "site-requirements": pipelineSpec({
    id: "site-requirements",
    reconcileTask: SR.RECONCILE_TASK,
    sectionPasses: SR.SECTION_PASSES,
    finalTask: SR.FINAL_TASK,
    finalLabel: "Requirements summary and traceability",
  }),
  // Eight sections and three passes, not twelve and four. A narrower product
  // padded out to the diagnostic's shape is a diagnostic sold at a discount.
  "mobilisation-review": pipelineSpec({
    id: "mobilisation-review",
    reconcileTask: MR.RECONCILE_TASK,
    sectionPasses: MR.SECTION_PASSES,
    finalTask: MR.FINAL_TASK,
    finalLabel: "Verdict and evidence ledger",
  }),
  "village-requirements": pipelineSpec({
    id: "village-requirements",
    reconcileTask: VR.RECONCILE_TASK,
    sectionPasses: VR.SECTION_PASSES,
    finalTask: VR.FINAL_TASK,
    finalLabel: "Summary, safety referrals and traceability",
  }),
  // A recurring service, so the unit of production is one evaluation per
  // package rather than one study. Eight sections, three passes, and the
  // working paper — the normalisation register — carries the value.
  procurement: pipelineSpec({
    id: "procurement",
    reconcileTask: PR.RECONCILE_TASK,
    sectionPasses: PR.SECTION_PASSES,
    finalTask: PR.FINAL_TASK,
    finalLabel: "Recommendation and audit trail",
  }),
  // The only agent whose input is another agent's approved output. Its scope
  // sheets and its pricing schedule are written in two separate passes so the
  // second is written against the first rather than alongside it — and then
  // reconciled by machine, below, because a pack whose price and scope have
  // drifted apart looks perfectly correct until the returns are in.
  "tender-pack": pipelineSpec({
    id: "tender-pack",
    reconcileTask: TP.RECONCILE_TASK,
    sectionPasses: TP.SECTION_PASSES,
    finalTask: TP.FINAL_TASK,
    finalLabel: "Issue summary, traceability and open items",
  }),
  // The mirror of the tender pack, pointed the other way: that one issues an
  // invitation to the market, this one answers one that has arrived. The same
  // two-pass ordering for the same reason — the submission checklist is
  // written BEFORE the responses, so the responses are written against the
  // list of what must be returned rather than the list being reconstructed
  // afterwards from whatever happened to get written — and the same machine
  // reconciliation, because a required deliverable with no response is, on
  // most public procurements, a rejected tender rather than a lost mark.
  bid: pipelineSpec({
    id: "bid",
    reconcileTask: BR.RECONCILE_TASK,
    sectionPasses: BR.SECTION_PASSES,
    finalTask: BR.FINAL_TASK,
    finalLabel: "Bid summary, traceability and open items",
  }),
  // The third product with a money reconciliation in it, and the only one
  // that runs every month for the life of an appointment. Value earned is
  // written in its own pass BEFORE the payment recommendations, so the
  // recommendations are constrained by the measurement rather than reconciled
  // with it afterwards.
  controls: pipelineSpec({
    id: "controls",
    reconcileTask: CR.RECONCILE_TASK,
    sectionPasses: CR.SECTION_PASSES,
    finalTask: CR.FINAL_TASK,
    finalLabel: "The month in one paragraph, traceability and open items",
  }),
  // The only register in the system that is CARRIED FORWARD, which gives it a
  // failure mode the one-off documents do not have: a row can quietly
  // disappear. So the register is written in one pass and its movement log in
  // the next, and the two are reconciled — neither can lose an interface
  // without the other contradicting it.
  design: pipelineSpec({
    id: "design",
    reconcileTask: IR.RECONCILE_TASK,
    sectionPasses: IR.SECTION_PASSES,
    finalTask: IR.FINAL_TASK,
    finalLabel: "The register in one paragraph, traceability and open items",
  }),
  // Nine lenses, written in five passes, because a lens written alongside
  // eight others is a paragraph and a lens written on its own pass is a
  // review. The findings register is written last, from all nine, so a
  // finding raised in a lens cannot be lost on the way to the table.
  challenge: pipelineSpec({
    id: "challenge",
    reconcileTask: CH.RECONCILE_TASK,
    sectionPasses: CH.SECTION_PASSES,
    finalTask: CH.FINAL_TASK,
    finalLabel: "The challenge in one paragraph, the findings register and the certificate",
  }),
};
export const PIPELINE_AGENTS = new Set(Object.keys(PIPELINE_SPECS));
/**
 * The stages a run reports as it works.
 *
 * A single-pass agent gets ONE stage, not the diagnostic's six. It used to
 * fall through to DIAGNOSTIC_SPEC, so asking for the stages of Workstream 2 came
 * back with "Reading the documents against each other", "The demand model"
 * and four other things it never does. That was harmless while single-pass
 * agents ran in the foreground and nothing read their stages. It stops being
 * harmless the moment they are worked in the background and the desk watches
 * a progress list, because the list would describe another agent's work.
 */
export const stagesFor = (agentId) =>
  PIPELINE_SPECS[agentId]
    ? PIPELINE_SPECS[agentId].stages
    : [{ key: "single", label: AGENT_BRIEFS[agentId]?.stageLabel || "Working" }];
export { DIAGNOSTIC_STAGES };

/**
 * Throws on the first required field the run is missing.
 *
 * A document supplied against a field answers it. The document text is
 * no longer folded into the field it belongs to — it travels as itself —
 * so a run whose whole answer is an attached programme would otherwise
 * be refused for having an empty programme box.
 */
export function assertInputs(agentId, inputs, documents = []) {
  const brief = AGENT_BRIEFS[agentId];
  if (!brief) throw new Error("Unknown agent.");
  const covered = new Set((documents || []).map((d) => d.field).filter(Boolean));
  const anyDocument = (documents || []).length > 0;
  for (const f of brief.fields) {
    if (!f.required) continue;
    if (String(inputs?.[f.name] || "").trim()) continue;
    if (covered.has(f.name) || (f.type === "textarea" && anyDocument)) continue;
    throw new Error(`"${f.label}" is required for this agent.`);
  }
}


/**
 * The tender pack's issue check, run on the finished pack rather than asked
 * for in the prompt.
 *
 * A tender pack fails in one way that nobody sees until the returns are in:
 * the scope sheet specifies work the pricing schedule gives the tenderer
 * nowhere to price, or the schedule asks for a price against something the
 * scope sheet never specified. Both produce a pack that reads perfectly and
 * returns prices that cannot be compared.
 *
 * Instructing the model to keep them aligned is not a control. Comparing the
 * two reference sets by machine, on every run, before anybody can approve it,
 * is — and the result goes into the run notes, where the person approving it
 * has to read it.
 */
function withPackCheck(result) {
  const { data } = splitPipelineOutput(result.output, TP.SECTIONS);
  const check = reconcileScopeToPrice(data[TP.SCOPE_SECTION] || "", data[TP.PRICE_SECTION] || "");
  return {
    ...result,
    packCheck: check,
    // Ahead of the pipeline's own notes: this is the one that decides whether
    // the pack may leave, so it is not read after four notes about pass length.
    notes: [...packNotes(check), ...(result.notes || [])],
  };
}

/**
 * The submission-completeness check, on every bid run.
 *
 * The mirror of withPackCheck. A required deliverable with no drafted
 * response is not a lost mark on most public and framework procurements, it
 * is a non-compliant tender — the whole submission rejected whatever is in
 * the rest of it. A deadline that is not a date is a timetable nobody can
 * work backwards from.
 *
 * Neither is something to leave to somebody's eye at eleven o'clock the night
 * before the deadline, which is exactly when a bid file is read.
 */
function withBidCheck(result, inputs = {}) {
  const { data } = splitPipelineOutput(result.output, BR.SECTIONS);
  const check = reconcileChecklistToResponse(data[BR.CHECKLIST_SECTION] || "", data[BR.RESPONSE_SECTION] || "");

  /**
   * THE SECOND AND THIRD READINGS OF THE SAME BID FILE.
   *
   * The checklist reconciliation above asks whether everything required was
   * answered. It does not ask whether the uncertainty registers agree with
   * each other, and it does not ask whether the document claims something
   * the company may not claim. Those are different questions with different
   * failure modes, and both are invisible to a reader who finds each section
   * individually correct.
   *
   * The tender registers reconcile the five record types: an answered
   * clarification that landed nowhere, an open one carried nowhere, a limit
   * the buyer cannot see, a risk funded twice or not at all.
   *
   * The position guard reads the whole output for the three claims this
   * business must never make. It is the first time those prohibitions are
   * checked in what the system writes rather than only stated in what it is
   * told.
   */
  const registers = reconcileTenderRegisters({
    clarifications: data.b5 || "",
    assumptions: data.b6 || "",
    risks: data.b6 || "",
    qualifications: data.b6 || "",
    opportunities: data.b6 || "",
  });
  const visit = checkSiteVisit({
    visited: /\bno\b/i.test(String(inputs.sitevisit || "")) && !/\byes\b/i.test(String(inputs.sitevisit || ""))
      ? "no"
      : (inputs.sitevisit ? "yes" : null),
    date: inputs.sitevisit || "",
    observations: inputs.observations || "",
    pricedBlind: inputs.pricedblind || "",
  });
  const position = checkPosition(result.output || "");

  /**
   * THE FOURTH READING, AND THE ONLY ONE THAT LEAVES THE DOCUMENT.
   *
   * The register reconciliation above compares the registers to each other.
   * Every fact it reads was typed into the same document by the same person,
   * so a risk register claiming its allowance sits in a package quote
   * reconciles whether or not any package quote carries it.
   *
   * This reads the priced lines. It only runs when there are priced lines to
   * read: the estimate is supplied separately and often does not exist yet,
   * and a cross-check with nothing on one side of it must say so rather than
   * report agreement. `estimateCrossStatement` is what says so, and it is
   * read on the approval screen whether or not there are findings.
   */
  /**
   * THE ESTIMATE OF RECORD FIRST, AND A PASTED TABLE ONLY IF THERE IS NO RUN.
   *
   * Naming an estimating run is a statement that the registers are to be
   * checked against the price as the engine admitted it. If that run cannot
   * be read, the check does NOT fall back to whatever was pasted: a check
   * that silently degrades from the strong form to the weak form reports the
   * weak form's result in the strong form's words, and nobody downstream can
   * tell which they are reading. The failure to read it is a note of its own.
   */
  const named = String(inputs.estimaterun || "").trim();
  const record = named ? estimateOfRecord(named) : null;

  let cross = null;
  if (record && record.ok) {
    cross = reconcileRegistersToEstimate({
      risks: data.b6 || "",
      assumptions: data.b6 || "",
      clarifications: data.b5 || "",
      estimateItems: record.lines,
      refusedLines: record.refused,
      source: { kind: "run", runId: record.runId, approved: record.approved, say: record.say },
    });
  } else if (!record) {
    const priced = estimateLines(inputs.estimate || "");
    if (priced.length) {
      cross = reconcileRegistersToEstimate({
        risks: data.b6 || "",
        assumptions: data.b6 || "",
        clarifications: data.b5 || "",
        estimateItems: priced,
        source: {
          kind: "pasted",
          say: `read from ${priced.length} priced line(s) pasted with this run, which is a copy of the estimate and not the estimate of record`,
        },
      });
    }
  }

  return {
    ...result,
    bidCheck: check,
    tenderCheck: registers,
    siteVisitCheck: visit,
    positionCheck: position,
    estimateCrossCheck: cross,
    estimateRecord: record,
    notes: [
      ...bidNotes(check),
      ...tenderNotes(registers),
      ...estimateOfRecordNotes(record),
      ...estimateCrossNotes(cross),
      ...(visit.ok ? [] : [`SITE VISIT — ${visit.say}.`]),
      ...positionNotes(position),
      ...(result.notes || []),
    ],
  };
}

/**
 * The payment check, on every monthly control report.
 *
 * The third of three reconciliations and the only one with money moving on the
 * other side of it. A payment recommended against a control account that does
 * not appear in the earned-value section is money leaving against work nobody
 * measured; a recommendation exceeding what that account earned is
 * over-certification, which is recovered by set-off if the supplier is
 * solvent and not at all if they are not.
 */
function withControlCheck(result) {
  const { data } = splitPipelineOutput(result.output, CR.SECTIONS);
  const check = reconcilePaymentsToEarned(data[CR.EARNED_SECTION] || "", data[CR.PAYMENT_SECTION] || "");
  return {
    ...result,
    controlCheck: check,
    notes: [...controlNotes(check), ...(result.notes || [])],
  };
}

/**
 * The interface continuity check, on every register issue.
 *
 * The fourth reconciliation and the only one that compares a document with
 * ITSELF rather than with the document before it in the pack. An interface
 * open last month and absent this month has either been closed, which is a
 * fact somebody must be told, or been lost — and only the movement log can
 * tell the two apart.
 */
function withInterfaceCheck(result) {
  const { data } = splitPipelineOutput(result.output, IR.SECTIONS);
  const check = reconcileRegisterToMovements(data[IR.REGISTER_SECTION] || "", data[IR.MOVEMENT_SECTION] || "");
  return {
    ...result,
    interfaceCheck: check,
    notes: [...interfaceNotes(check), ...(result.notes || [])],
  };
}

/**
 * The challenge check, on every challenge report — the fifth reconciliation.
 *
 * The other four compare two things that must agree. This one compares a
 * review against what a review has to be, because an adversarial review has a
 * failure mode the other agents do not: producing something that reads as
 * thorough and contains nothing anybody can act on. Nine headings, forty
 * paragraphs, no finding with a location, and it is filed as assurance.
 *
 * And an absence of findings under a lens is indistinguishable from the lens
 * never having been applied. Only the machine can tell the two apart, by
 * looking for the heading and for something underneath it.
 */
function withChallengeCheck(result) {
  const { data } = splitPipelineOutput(result.output, CH.SECTIONS);
  // The whole report is read, not only the findings table: the lenses are
  // proved by their own sections, and a table with no lenses above it is a
  // list somebody wrote rather than a review somebody performed.
  const check = reconcileChallenge(result.output);
  return {
    ...result,
    challengeCheck: check,
    findingsSection: data[CH.FINDINGS_SECTION] || "",
    notes: [...challengeNotes(check), ...(result.notes || [])],
  };
}

/**
 * Run one agent for real. Returns { output, model, usage }.
 *
 * A pipeline agent takes several minutes and reports progress through
 * `onStage`; the caller runs it in the background and polls. Everything
 * else is one call and returns when it returns.
 */
export async function runAgent(agentId, inputs, runBy, { onStage, visuals, resume, documents = [] } = {}) {
  const brief = AGENT_BRIEFS[agentId];
  if (!brief) throw new Error("Unknown agent.");
  const { model } = getProvider();
  assertInputs(agentId, inputs, documents);

  /**
   * THE APPOINTMENT, PUT IN FRONT OF THE AGENT RATHER THAN LEFT TO IT.
   *
   * Seven of these agents write text that names a contracting party: an
   * Employer's Requirements clause, an interface matrix row, a payment
   * mechanism, a tender instruction. Which party is correct depends entirely
   * on the delivery model the engagement was signed under, and until now
   * nothing in the system told the agent which one that was. So a Management
   * Integrator engagement could produce a package that leaves the enquiry
   * with the client, and an Advisory engagement could produce one that says
   * ETABLIX contracts the suppliers — which is not a style error. It is a
   * material misstatement of the commercial arrangement, in a document the
   * client issues to the market.
   *
   * It is appended to the system prompt rather than mixed into the inputs
   * because it is a constraint on everything written, not one more fact to be
   * weighed against the others. Where no model is recorded the clause
   * forbids stating who contracts at all and makes it an open decision — a
   * visible gap rather than a confident guess.
   */
  const carriesModel = (brief.fields || []).some((f) => f.name === DELIVERY_MODEL_FIELD.name);
  const appointment = carriesModel
    ? `\n\n${deliveryBrief(inputs?.[DELIVERY_MODEL_FIELD.name])}`
    : "";

  /**
   * THE CURRENT PRIORITY, WHERE ONE HAS BEEN APPROVED.
   *
   * This is the whole point of the demand-reading engine: it is a control
   * layer over the agents that already exist, not an agent of its own. It
   * changes what a handful of them lead with, at run time, through a record
   * that was approved by a second named person and that expires on a date.
   *
   * FOUR THINGS ABOUT HOW IT IS ADDED, AND EACH ONE IS A RULE RATHER THAN A
   * CHOICE.
   *
   *   · IT IS DATA AND IT SAYS SO. The block names itself as a record, states
   *     that it carries no authority, and states that anything above it wins.
   *     Text that arrives in a prompt looking like an instruction gets
   *     followed like one, so it is labelled before it is read.
   *   · IT CAN ONLY NARROW. `briefForAgent` refuses a brief that offers a
   *     claim the installation never approved or that drops a standing
   *     prohibition. A record in a database does not get to relax this
   *     company's position on Principal Contractor, self-delivery, holding
   *     the supplier contracts or quoting a price.
   *   · IT REACHES FIVE AGENTS, NOT THIRTY-FOUR. An agent whose output a
   *     demand brief has nothing to say about gets nothing, and its prompt is
   *     byte-for-byte what it was before this existed.
   *   · IT IS APPENDED AFTER THE APPOINTMENT AND THEREFORE AFTER EVERYTHING
   *     THAT CONSTRAINS, so the last word belongs to the constraints and not
   *     to this week's priority.
   *
   * Where nothing is approved, or it has expired, or it does not resolve for
   * this market and channel, this is the empty string and the run is
   * unchanged. That is the normal case.
   */
  let priority = "";
  try {
    const resolved = briefForAgent(agentId);
    priority = briefBlock(resolved);
  } catch {
    // A fault in the demand engine must never stop an agent run. An empty
    // string is the correct degradation: the agent does what it did before.
    priority = "";
  }

  if (PIPELINE_AGENTS.has(agentId)) {
    const result = await runPipeline({
      spec: PIPELINE_SPECS[agentId],
      anthropic: client(),
      model,
      // THE STANDARD IS NO LONGER APPENDED HERE, because it is now inside
      // COMPANY_BRIEF and therefore inside brief.system. It used to be added
      // on this line alone, which meant the ten pipeline agents were held to
      // it and the other twenty — estimating, commercial, programme, notice,
      // obligation among them — were not. Appending it again would send it
      // twice.
      system: `${brief.system}${appointment}${priority}`,
      brief,
      inputs,
      documents,
      visuals,
      onStage,
      resume,
    });
    if (agentId === "tender-pack") return withPackCheck(result);
    if (agentId === "bid") return withBidCheck(result, inputs);
    if (agentId === "controls") return withControlCheck(result);
    if (agentId === "design") return withInterfaceCheck(result);
    if (agentId === "challenge") return withChallengeCheck(result);
    return result;
  }

  const parts = brief.fields
    .map((f) => {
      const v = String(inputs?.[f.name] || "").trim();
      return v ? `## ${f.label}\n${v}` : null;
    })
    .filter(Boolean);

  const documentBlock = (documents || [])
    .map((d) => `===== DOCUMENT: ${d.name}${d.pages ? ` (${d.pages} pages)` : ""} =====\n${d.text}`)
    .join("\n\n");

  /**
   * THE MACHINE FINDINGS COME FIRST, AND THEY BIND.
   *
   * Five agents already reconciled their own output by machine after the
   * model had written it — the tender pack's price against its scope, the
   * bid's checklist against its responses, the valuation against what was
   * measured. That ordering is right when the model is producing the
   * document and the machine is checking it.
   *
   * The engines added after them work the other way round. The arithmetic IS
   * the deliverable: whether a time bar has expired, whether a claim was
   * notified inside it, whether an obligation has an owner. A model asked to
   * work that out will write a better sentence and will eventually write a
   * date that was not in its inputs. So the engine runs FIRST, its findings
   * are handed to the model as the facts to write from, and the model's job
   * is the report rather than the answer.
   *
   * And a machine check may STOP a run. An agent that has been told the
   * facts are missing and writes anyway produces the most dangerous thing in
   * this system: a confident document resting on nothing.
   */
  let machine = null;
  if (typeof brief.machine === "function") {
    machine = brief.machine(inputs, { runBy });
    if (machine?.stop) {
      const err = new Error(machine.say || machine.faults?.[0] || "The machine check refused this run before it started.");
      err.machine = machine;
      throw err;
    }
  }
  const machineBlock = machine?.text
    ? `\n\n## THE MACHINE FINDINGS — these are the facts. Write from them and do not recompute them.\n\n${machine.text}`
    : "";

  const prompt =
    `Run your task on the following inputs. Prepared by ${runBy} — address the output to them for review.\n\n${parts.join("\n\n")}` +
    machineBlock +
    (documentBlock ? `\n\n## The documents supplied with this run\n\n${documentBlock}` : "");

  /**
   * THE SINGLE-PASS AGENTS ARE WRITTEN TO THE END TOO.
   *
   * They were not. One call, 16,000 tokens, and a `truncated: true` flag on
   * the way out. The pipeline agents have been continuing their passes for
   * weeks; agents 1 to 7 — including Workstream 2, which reads a received tender
   * and is the one most likely to meet the ceiling, because an ITT's
   * requirements register is one row per requirement — simply stopped.
   *
   * A requirements register that stops at requirement 60 of 140 is not a
   * shorter register. It is a compliance matrix with eighty holes in it, and
   * nothing on the page says which eighty.
   *
   * So the same continuation the pipeline uses runs here: continue from the
   * exact character it stopped at, append with nothing in between, and keep
   * going until the model stops truncating or stops adding text. The output
   * ceiling per call is the provider's; the ceiling on the ANSWER is now gone.
   */
  const one = async (task) => {
    // Streamed rather than awaited whole. At this max_tokens a single call
    // can run for minutes, and a non-streamed request of that length is a
    // socket held open with nothing on it — which is exactly what a request
    // timeout is built to kill. Streaming keeps the connection demonstrably
    // alive for as long as the answer takes, so length stops being a failure
    // mode. `.finalMessage()` gives back the same object `.create()` did, so
    // nothing below this line changes.
    const response = await client().messages.stream({
      model,
      max_tokens: SINGLE_PASS_MAX_TOKENS,
      system: `${brief.system}${appointment}${priority}`,
      messages: [{ role: "user", content: task }],
    }).finalMessage();
    if (response.stop_reason === "refusal") {
      throw new Error("The provider declined this request" + (response.stop_details?.explanation ? `: ${response.stop_details.explanation}` : "."));
    }
    return {
      text: response.content.filter((b) => b.type === "text").map((b) => b.text).join("\n"),
      model: response.model,
      truncated: response.stop_reason === "max_tokens",
      usage: {
        input: response.usage.input_tokens,
        output: response.usage.output_tokens,
        cacheRead: response.usage.cache_read_input_tokens || 0,
        cacheWrite: response.usage.cache_creation_input_tokens || 0,
      },
    };
  };

  // The single stage is reported, so a background run shows as working and
  // then as done rather than sitting at "pending" for ever once it has
  // finished. Same contract the pipeline passes use.
  onStage?.({ key: "single", state: "running", index: 0 });

  let r = await one(prompt);
  let output = r.text;
  // The single-pass agents are metered on the same terms as the pipeline
  // ones. They were not: their usage carried input and output only, so a
  // single-pass run's cache tokens were invisible and its cost understated.
  const cap = budgetFor(agentId);
  const acuMeter = meter({ bidId: agentId, cap });
  const unpriced = new Set();
  const meterCall = (x) => {
    const priced = acuMeter.consume(callFromUsage(x.usage, { model: x.model || model, agentId, stage: "single" }));
    if (!priced.ok && !priced.wouldExceed) unpriced.add(x.model || model || "(unnamed model)");
    return priced;
  };
  meterCall(r);
  const usage = {
    input: r.usage.input,
    output: r.usage.output,
    cacheRead: r.usage.cacheRead || 0,
    cacheWrite: r.usage.cacheWrite || 0,
  };
  let rounds = 0;
  let stalled = false;

  let overflowed = false;
  while (r.truncated) {
    // Same two controls as a pipeline pass: stop when it stops making
    // progress, and stop when the volume says this is a loop rather than a
    // long answer. Neither is a budget — an honest answer never meets them.
    if (output.length >= PASS_CHAR_CEILING) { overflowed = true; break; }
    if (rounds >= CONTINUATION_GUARD) break;
    rounds += 1;
    // Only the tail is resent. The inputs and the documents are already in
    // the request above; the model needs to see where its own pen stopped.
    r = await one(`${prompt}\n\n---\n\n${continuationInstruction(output.slice(-4000))}`);
    usage.input += r.usage.input;
    usage.output += r.usage.output;
    usage.cacheRead += r.usage.cacheRead || 0;
    usage.cacheWrite += r.usage.cacheWrite || 0;
    meterCall(r);
    if (r.text.trim().length < STALL_CHARS) { stalled = true; output += r.text; break; }
    output += r.text;
  }

  if (!output.trim()) throw new Error("The agent returned no output — try again with more specific inputs.");

  // Written down as it lands, like a pipeline pass. A single-pass run that
  // took twenty minutes and many continuations is as expensive to lose to a
  // container being recreated as a six-pass one.
  onStage?.({ key: "single", state: "done", index: 0, text: output });

  const notes = [];
  if (r.truncated) {
    notes.push(
      `This output is INCOMPLETE. It was continued ${rounds} time${rounds === 1 ? "" : "s"}, wrote ` +
      `${output.length.toLocaleString("en-GB")} characters, and is still cut off` +
      (stalled
        ? " — the last continuation added almost nothing, so the model stalled rather than ran out of room."
        : overflowed
          ? `, passing the ${PASS_CHAR_CEILING.toLocaleString("en-GB")}-character ceiling for one answer. An answer that long is looping rather than writing.`
          : `, having reached the continuation backstop of ${CONTINUATION_GUARD} calls.`) +
      " Do not rely on it as a complete answer: what is missing is whatever came after the last line."
    );
  } else if (rounds) {
    notes.push(`The output reached the per-call length limit and was continued in ${rounds} further call${rounds === 1 ? "" : "s"} — it is complete.`);
  }

  if (unpriced.size) {
    notes.push(`COST NOT KNOWN: no ACU rate is configured for ${[...unpriced].join(", ")}, so this run is unpriced. It is reported as unpriced rather than as free.`);
  }
  return {
    output, model: r.model, truncated: r.truncated, usage, notes,
    // Kept on the run, not just used in the prompt. The deliverable cites
    // these findings, so the run has to hold what they were on the day —
    // exactly as the valuation holds the reconciliation the desk approved
    // against, rather than recomputing it when somebody opens the page.
    ...(machine ? { machine } : {}),
    acu: { ...summarise(acuMeter, { agentId, cap }), unpriced: [...unpriced] },
  };
}
