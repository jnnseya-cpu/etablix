/**
 * Document studio — plug-and-play commercial and management documents.
 *
 * Pick a template, fill the structured form, and the studio assembles a
 * branded, numbered, print-ready document (browser print → PDF). Every
 * generated document is registered with its number, so the record of
 * what was issued is the system, not a folder of files.
 *
 * Templates: invoice, payment application, fee quotation, purchase
 * order / subcontract order, payment / pay-less notice, variation
 * instruction, weekly client report. The wording blocks (payment
 * terms, HGCRA notices, reverse-charge statements) are pre-drafted so
 * documents leave the desk compliant by default.
 */

import { Router } from "express";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { ROLES, ACCESS, DELIVERY_MODELS, OFFERABLE_MODELS, deliveryModelLabel } from "../../shared/constants.js";
import { collection, insert, update, remove, recordLedger, getSettings, saveSettings } from "../lib/store.js";
import { sessionFromQuery } from "../middleware/auth.js";
import { AGENT_BRIEFS } from "../lib/ai.js";
import { diagnosticDates, releaseStatus, human as humanDate, DIAGNOSTIC_WORKING_DAYS } from "../lib/workingdays.js";
import { SECTIONS as SR_SECTIONS } from "../lib/pipelines/site-requirements.js";
import { SECTIONS as MR_SECTIONS } from "../lib/pipelines/mobilisation-review.js";
import { SECTIONS as VR_SECTIONS } from "../lib/pipelines/village-requirements.js";
import { SECTIONS as PR_SECTIONS } from "../lib/pipelines/procurement.js";
import { SECTIONS as TP_SECTIONS } from "../lib/pipelines/tender-pack.js";
import { SECTIONS as BR_SECTIONS } from "../lib/pipelines/bid-response.js";
import { SECTIONS as CR_SECTIONS } from "../lib/pipelines/control-report.js";
import { SECTIONS as IR_SECTIONS } from "../lib/pipelines/interface-register.js";
import { SECTIONS as CH_SECTIONS } from "../lib/pipelines/challenge.js";
import { challengeStatement } from "../lib/challengecheck.js";
import { mayIssue, issueState, CHALLENGE_REQUIRED } from "../lib/l7/issue.js";
import { splitPipelineOutput } from "../lib/sections.js";
import { packStatement } from "../lib/tenderpack.js";
import { bidStatement } from "../lib/bidcheck.js";
import { estimateCrossStatement } from "../lib/tendercheck.js";
import { controlStatement } from "../lib/controlcheck.js";
import { interfaceStatement } from "../lib/interfacecheck.js";

const router = Router();

/**
 * Watermarks.
 *
 * Two different questions hide behind "put a watermark on it", and conflating
 * them is how a release control gets quietly defeated:
 *
 *   WHAT WORD is stamped across the page        → `mark`
 *   IS THIS THE CONTROLLED COPY                 → `sample`
 *
 * They are independent. DRAFT and CONFIDENTIAL go on the REAL document and
 * must not change a thing about it — the hold banner, the delivery dates and
 * the issue date all stay, because the document is still that document.
 * `sample` is the one that says "this is not the controlled copy of
 * SSD-2026-014", and only that suppresses the banner and the dates.
 *
 * So `?mark=CONFIDENTIAL` cannot be used to get a report out before its
 * promised date, and nobody has to remember the difference.
 *
 * The word comes from this list rather than from the query string. An
 * arbitrary string would be escaped anyway, but a document is not a place for
 * a free-text stamp: "DARFT" across eleven pages is worse than no mark, and
 * an allowlist is also the documentation of what marks exist.
 *
 * `tone: "red"` is for marks that restrict what the reader may do with the
 * page. Gold is for marks that describe its status.
 */
const MARKS = [
  { word: "DRAFT",                    tone: "gold", note: "Not final. Content may change." },
  { word: "SAMPLE",                   tone: "gold", note: "Shows the shape of the deliverable." },
  { word: "SPECIMEN",                 tone: "gold", note: "Synthetic content." },
  { word: "FOR REVIEW",               tone: "gold", note: "Issued for comment, not for use." },
  { word: "COPY",                     tone: "gold", note: "Not the controlled original." },
  { word: "CONFIDENTIAL",             tone: "red",  note: "Restricted circulation." },
  { word: "COMMERCIAL IN CONFIDENCE", tone: "red",  note: "Commercially sensitive." },
  { word: "NOT FOR ISSUE",            tone: "red",  note: "Must not leave the company." },
  { word: "SUPERSEDED",               tone: "red",  note: "A later revision exists." },
  { word: "VOID",                     tone: "red",  note: "Withdrawn. Do not rely on it." },
  { word: "UNPAID PROOF",             tone: "red",  note: "Tiled. Readable, not usable. Clears on payment.", tile: true },
];

/**
 * The watermark a document gets on its own, from its state.
 *
 * Two states earn one without anybody choosing it:
 *
 *   awaiting the client's decision  → DRAFT, one diagonal mark
 *   approved but not paid for       → UNPAID PROOF, tiled
 *
 * The second is the commercial one and its TIMING is the whole mechanism. A
 * heavy watermark applied after a client refuses to pay achieves nothing:
 * they already have the file, and re-marking the server's copy does not
 * reach the PDF in their inbox. So the proof copy is marked FROM THE MOMENT
 * IT IS APPROVED and the clean copy is released when payment is recorded.
 * The client never holds a usable deliverable they have not paid for, and
 * nobody has to do anything punitive later.
 *
 * It is a proof copy, not a damaged one. Every word is legible — which is
 * what makes it a fair thing to hand over, and what keeps it defensible if
 * the invoice is ever disputed. The marks make it unusable as a working
 * document, not unreadable as a report.
 */
export function stateMark({ awaitingDecision = false, unpaid = false } = {}) {
  if (unpaid) return { mark: "UNPAID PROOF", tile: true };
  if (awaitingDecision) return { mark: "DRAFT", tile: false };
  return {};
}
const markFor = (raw) => {
  const want = String(raw || "").trim().toUpperCase();
  return want ? MARKS.find((m) => m.word === want) || null : null;
};

const deliveryFinance = requireRole(...ACCESS.DELIVERY_FINANCE);
const admin = requireRole(ROLES.ADMIN);

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const money = (n) => "£" + Number(n || 0).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const clampStr = (v, max = 400) => String(v ?? "").trim().slice(0, max);
const toNum = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const today = () => new Date().toISOString().slice(0, 10);

// ------------------------------------------------------------ billing settings

const DEFAULT_BILLING = {
  bankName: "", accountName: "JNN GLOBAL LTD t/a ETABLIX", sortCode: "", accountNumber: "",
  vatNumber: "", cisUtr: "", paymentTermsDays: 14,
};

const billing = () => ({ ...DEFAULT_BILLING, ...(getSettings().billing_settings || {}) });

router.get("/billing", requireAuth, deliveryFinance, (req, res) => res.json({ billing: billing() }));

router.put("/billing", requireAuth, admin, (req, res) => {
  const patch = {};
  for (const k of ["bankName", "accountName", "sortCode", "accountNumber", "vatNumber", "cisUtr"]) {
    if (k in req.body) patch[k] = clampStr(req.body[k], 80);
  }
  if ("paymentTermsDays" in req.body) patch.paymentTermsDays = Math.max(1, Math.min(90, toNum(req.body.paymentTermsDays) || 14));
  saveSettings({ billing_settings: { ...billing(), ...patch } });
  res.json({ billing: billing() });
});

// ------------------------------------------------------------------ templates

const VAT_MODES = [
  { id: "standard", label: "Standard VAT 20%" },
  { id: "reverse", label: "Domestic reverse charge (CIS contractor client)" },
  { id: "none", label: "No VAT / outside scope" },
];

/**
 * A pipeline deliverable's document, from its section list.
 *
 * Agents 9 to 12 all produce the same document shape and only the sections,
 * the labels and the legal note differ. Written out four times these would
 * drift the first time an agent's headings changed.
 */
function PIPELINE_TEMPLATE({ id, prefix, name, documentTitle, description, sections, summaryLabel, appendixLabel, legal, parts = false, partNoun = "Part" }) {
  return {
    id, prefix, name, documentTitle, description, sections, summaryLabel, appendixLabel, legal, parts, partNoun,
    pipeline: true,
    fields: [
      F("client", "Client / organisation", "text", { required: true }),
      F("project", "Project / site", "text", { required: true }),
      F("handover", `Information handover date — the issue date is ${DIAGNOSTIC_WORKING_DAYS} working days after this`, "date", { required: true }),
      F("basis", "Basis of preparation", "textarea", { placeholder: "Information relied on, and what was not provided" }),
      F("findings", summaryLabel, "textarea", { required: true }),
      ...sections.map(([sid, label], i) => F(sid, `${i + 1}. ${label}`, "textarea")),
      ...(parts ? [F("packStatement", "Issue check — produced by the system, not typed", "textarea",
        { placeholder: "Filled in when the pack is drafted from an approved run: the scope-to-price reconciliation as the engine performed it." })] : []),
      F("appendix", appendixLabel, "textarea"),
    ],
  };
}

const F = (name, label, type = "text", opts = {}) => ({ name, label, type, ...opts });
const LINES = (label = "Line items") => F("lines", label, "lines");


/**
 * The twelve deliverables of a Site Systems Diagnostic, in the order the
 * website promises them and the order Workstream 8 is required to produce
 * them. One list drives the document fields, the specimen's contents
 * page, and the splitter that turns an approved agent run into a draft —
 * so the promise, the agent and the document can never drift apart.
 */
export const DIAGNOSTIC_SECTIONS = [
  ["s1", "Site-service package map"],
  ["s2", "Scope-gap assessment"],
  ["s3", "Supplier-interface matrix"],
  ["s4", "Workforce-demand profile"],
  ["s5", "Temporary-utility demand assessment"],
  ["s6", "Welfare and accommodation requirements"],
  ["s7", "Mobilisation constraints"],
  ["s8", "Procurement strategy"],
  ["s9", "Preliminary risk register"],
  ["s10", "Indicative cost structure"],
  ["s11", "Recommended delivery model"],
  ["s12", "30/60/90-day mobilisation actions"],
];

/** The two sections the client-facing specimen shows in full. */
export const SPECIMEN_SECTIONS = ["s3", "s7"];

/** Each pipeline agent's sections, in the order its document is read. */
export const SITEREQ_SECTIONS = SR_SECTIONS;
export const MOBREVIEW_SECTIONS = MR_SECTIONS;
export const VILLAGE_SECTIONS = VR_SECTIONS;
export const PROCUREMENT_SECTIONS = PR_SECTIONS;
export const TENDERPACK_SECTIONS = TP_SECTIONS;
export const BIDRESPONSE_SECTIONS = BR_SECTIONS;
export const CONTROLREPORT_SECTIONS = CR_SECTIONS;
export const INTERFACEREGISTER_SECTIONS = IR_SECTIONS;
export const CHALLENGE_SECTIONS = CH_SECTIONS;

export const TEMPLATES = [
  {
    id: "diagnostic", prefix: "SSD", name: "Site Systems Diagnostic report",
    description: "The paid entry engagement as an issued document: the one-paragraph findings and all twelve deliverables, branded and numbered in the SSD series. Draft it from an approved Workstream 8 run rather than typing it.",
    fields: [
      F("client", "Client / organisation", "text", { required: true }),
      F("project", "Project / site", "text", { required: true }),
      F("siteRef", "Site reference or location", "text"),
      F("handover", `Information handover date — the issue date is ${DIAGNOSTIC_WORKING_DAYS} working days after this`, "date", { required: true }),
      F("basis", "Basis of preparation", "textarea", { placeholder: "Information relied on, and what was not provided" }),
      F("findings", "Findings in one paragraph", "textarea", { required: true }),
      ...DIAGNOSTIC_SECTIONS.map(([id, label], i) => F(id, `${i + 1}. ${label}`, "textarea")),
      F("appendix", "Appendix A — document reconciliation ledger", "textarea", {
        placeholder: "Which of the client's own documents disagree with which",
      }),
    ],
  },
  // Four of the five Model A deliverables produce a document of the same
  // shape — a summary paragraph, its own numbered sections, an appendix — so
  // the template is built from the section list rather than written out four
  // times. Four copies would drift the first time any agent's headings moved.
  PIPELINE_TEMPLATE({
    id: "mobreview", prefix: "MRR", name: "Mobilisation-readiness review",
    documentTitle: "Mobilisation-readiness review",
    description: "Workstream 10's eight deliverables as an issued document: the verdict, the eight sections, and the evidence ledger. Draft it from an approved Workstream 10 run.",
    sections: MR_SECTIONS,
    summaryLabel: "Verdict in one paragraph",
    appendixLabel: "Appendix A — evidence and assertion ledger",
    legal: "This review is decision support. Every readiness statement carries its evidence class — observed, evidenced, asserted or unknown — and a verdict resting substantially on assertion says so. Every load, ratio, rate and duration is a first-pass planning figure requiring validation by a competent person. Nothing here is a design, a price or an instruction, and nothing in it appoints ETABLIX as Principal Contractor under CDM 2015.",
  }),
  PIPELINE_TEMPLATE({
    id: "village", prefix: "WVR", name: "Workforce Village Requirements Package",
    documentTitle: "Workforce Village Requirements Package",
    description: "Workstream 11's twelve deliverables as an issued document. Fire strategy and life safety are referred to a competent person and the fire authority, never settled here. Draft it from an approved Workstream 11 run.",
    sections: VR_SECTIONS,
    summaryLabel: "Requirements summary in one paragraph",
    appendixLabel: "Appendix A — traceability, safety referrals and open items",
    legal: "This package is a drafting service and decision support. It is NOT a fire strategy: fire, means of escape, compartmentation, alarm and detection, evacuation and fire-service access are life-safety matters for determination by a competent fire engineer and the fire and rescue authority, and every item so marked must be determined by them before the village is built or occupied. It is not a design, not a price and not legal advice, and nothing within it appoints ETABLIX as Principal Contractor under CDM 2015. Requirements marked [PROPOSED] require the client's approval before issue. Every bed count, load, volume and duration is a first-pass planning figure requiring validation by a competent person.",
  }),
  PIPELINE_TEMPLATE({
    id: "tendereval", prefix: "TEV", name: "Tender evaluation report",
    documentTitle: "Tender evaluation report",
    description: "Workstream 12's eight deliverables as an issued document: the recommendation, the normalised comparison, and the audit trail that lets the award be defended. Draft it from an approved Workstream 12 run.",
    sections: PR_SECTIONS,
    summaryLabel: "Recommendation in one paragraph",
    appendixLabel: "Appendix A — audit trail and open items",
    legal: "This report is a recommendation for a named human with delegated authority to accept or reject. ETABLIX does not award, does not place orders and does not commit the client to any supplier. Adjustments made to bring returns onto a common basis are shown with their source and are open to challenge; where an adjustment could not be derived it is carried as an open item and the ranking is provisional. Questions of financial standing, legal exposure and challenge risk are flagged for the client's own advisers rather than resolved.",
  }),
  // The only deliverable whose sections are not chapters of one report but
  // SEPARATE ISSUABLE DOCUMENTS. It is registered and numbered once, because
  // it is issued once and a document register with eight rows for one issue
  // is a register nobody can reconcile — and every part prints on its own at
  // /render?part=N, which is how a tenderer actually receives it.
  PIPELINE_TEMPLATE({
    id: "ittpack", prefix: "ITT", name: "Invitation to tender — the pack that goes to market",
    documentTitle: "Invitation to tender",
    description: "Workstream 13's eight parts as the files that go to market: instructions, conditions, a scope sheet per package, the blank pricing schedule, the return forms, the form of tender and the issue register. Each part prints on its own. Draft it from an approved Workstream 13 run.",
    sections: TP_SECTIONS,
    summaryLabel: "Issue summary in one paragraph",
    appendixLabel: "Appendix A — traceability and open items",
    parts: true,
    legal: "This pack is prepared and administered by ETABLIX for the client. THE CLIENT ISSUES IT AND THE CLIENT AWARDS: ETABLIX does not award, does not place orders and does not commit the client to any tenderer. It is assembled from the approved Site Management Requirements Package and adds no requirement to it; anything that package left unsettled is carried as an open item in Part 8 and must be closed before issue. It is a drafting service and not legal advice — a payment mechanism mixing construction operations with pure services, a liability cap or an indemnity is flagged for the client's construction solicitor rather than settled. Nothing in it appoints ETABLIX as Principal Contractor under CDM 2015.",
  }),
  // The bid file. Like the ITT pack its parts are separate documents rather
  // than chapters — the drafted responses go into a portal one at a time, and
  // the submission register is read by whoever uploads them — so every part
  // prints on its own at /render?part=N.
  //
  // Registered and numbered ONCE, because it is submitted once.
  PIPELINE_TEMPLATE({
    id: "bidfile", prefix: "BID", name: "Bid file — the response to an invitation we have received",
    documentTitle: "Bid file",
    description: "Workstream 2's eight parts as the bid file: the requirements register with a verbatim quote against every row, the compliance matrix, the submission checklist and timetable, the drafted responses, the clarification schedule, the bid position and risk, the responsibility matrix and programme, and the submission register. Each part prints on its own. Draft it from an approved Workstream 2 run.",
    sections: BR_SECTIONS,
    summaryLabel: "Bid summary in one paragraph",
    appendixLabel: "Appendix A — traceability and open items",
    parts: true,
    partNoun: "Part",
    legal: "This bid file is drafted by ETABLIX against an invitation received from the client or contracting authority named in it, and adds no requirement to that invitation. THE BID OWNER APPROVES AND SUBMITS IT: nothing in it is an offer, a price or a commitment until a person with delegated authority has reviewed and signed it. No accreditation, certification, membership or project reference is claimed in it that is not evidenced in the inputs to the run it was drafted from; anything an answer needs and does not have is marked EVIDENCE REQUIRED and carried as an open item in Part 8. ETABLIX is not a main contractor and does not tender for the design, construction or commissioning of the permanent asset. Where an invitation would place a CDM 2015 duty holder role on ETABLIX the role is named rather than accepted: those duties are taken only by explicit, priced and insured appointment. It is a drafting service and not legal advice — a liability cap, an indemnity or a payment mechanism is flagged for a construction solicitor rather than settled.",
  }),
  // The monthly control report. Its parts print separately for a different
  // reason from the other two: the client's commercial team reads the
  // valuation and the payment recommendations, and their board reads the
  // position and the forecast. Sending eight parts to both is how neither
  // reads any of it.
  PIPELINE_TEMPLATE({
    id: "control", prefix: "MCR", name: "Monthly control report",
    documentTitle: "Monthly control report",
    description: "Workstream 5's eight parts: the position at period end, earned value by control account, change control, the valuation, the payment recommendations with their statutory dates, the cost forecast, cash and exposure, and the certificate with the decisions required. Produced every month for the life of a Model 02 or Model 03 appointment. Draft it from an approved Workstream 5 run.",
    sections: CR_SECTIONS,
    summaryLabel: "The month in one paragraph",
    appendixLabel: "Appendix A — traceability and open items",
    parts: true,
    legal: "This report is decision support and a recommendation. Under the Management Integrator model the client contracts directly with every supplier and pays them directly — ETABLIX never holds supply-chain money — so ETABLIX RECOMMENDS AND THE CLIENT PAYS, by a named person with delegated authority. It is not a certificate under any contract unless the appointment expressly says it is, and it does not say so by default. Every sum recommended for payment is measured against a control account and does not exceed the value earned on it; that reconciliation is performed by the system on every run and printed in Part 8. Every figure resting on assertion rather than measurement says so on its own row. Nothing in it instructs change, settles a claim, agrees an extension of time or overwrites the baseline. Where a position is significant legal exposure — a withholding, a set-off, a claim or a termination — it is flagged for the client's construction solicitor rather than settled.",
  }),
  // The interface register. Its parts print separately because the register
  // itself is circulated to every package while the demand model and the
  // change table are read by the design coordinator alone.
  PIPELINE_TEMPLATE({
    id: "interfaces", prefix: "IFR", name: "Interface register — issued monthly and carried forward",
    documentTitle: "Interface register",
    description: "Workstream 3's eight parts: the package boundary matrix, the interface register itself, the movement log that makes it a living document, the interfaces at risk, the demand and capacity model behind them, the handover sequence, the change that moved them, and the certificate. Reissued every month with every reference carried forward. Draft it from an approved Workstream 3 run.",
    sections: IR_SECTIONS,
    summaryLabel: "The register in one paragraph",
    appendixLabel: "Appendix A — traceability and open items",
    parts: true,
    legal: "This register RECORDS ownership as the project has agreed it; it does not assign it. An owner written into this register and accepted by nobody is not an owner. It is decision support: every design position, load, ratio, diversity factor and duration in it is a first-pass planning figure requiring validation by a competent person before use. Anything touching life safety — a fire strategy, means of escape, a structural load or an electrical protection scheme — is flagged for a competent person and, where relevant, the fire and rescue authority, and is never resolved here. Nothing in it appoints anybody, instructs change, accepts work or closes an interface: it records that somebody else has. Every interface carried forward from the previous issue is either in this register or logged as closed in Part 3, and that reconciliation is performed by the system on every issue and printed in Part 8.",
  }),
  // The challenge report. Its parts print separately because the findings
  // register is circulated to the author to work through while the certificate
  // goes to whoever decides whether the submission goes at all.
  PIPELINE_TEMPLATE({
    id: "challenge", prefix: "CHR", name: "Challenge report — the adversarial review before a submission goes",
    documentTitle: "Challenge report",
    description: "Workstream 14's eleven parts: the nine review lenses, each written on its own pass, then the findings register and the certificate. It is issued against another agent's finished output and it is deliberately not given that agent's reasoning — a challenger who reads why something was done is persuaded by it, and the evaluator will not have that document either. Draft it from an approved Workstream 14 run.",
    sections: CH_SECTIONS,
    summaryLabel: "The challenge in one paragraph",
    appendixLabel: "Appendix A — every finding traced to where it was found",
    parts: true,
    legal: "This report is an ADVERSARIAL REVIEW and not an approval. It records what was found wrong; it does not certify that anything is right, and an absence of findings under a lens means only that this review did not find one. It is issued by a run independent of the one that produced the document reviewed — a different prompt lineage and, where one is available, a different model route — and Part 11 states that independence so a reader can test it rather than assume it. A CRITICAL finding is a hard block and cannot be disposed of: it is corrected or the submission does not go. A HIGH finding blocks unless somebody with authority records a disposition, with a date, in their own name. Nothing in this report approves a price, accepts a design, closes a safety matter or authorises a submission: those remain with the people who hold that authority. Every finding names one lens, one severity, a location in the document and the change required, and that is checked by the system on every issue and printed in Part 10.",
  }),
  {
    id: "sitereq", prefix: "SMR", name: "Site Management Requirements Package",
    documentTitle: "Site Management Requirements Package",
    description: "Workstream 9's twelve deliverables as an issued document: the requirements summary, the twelve sections, and the traceability appendix. Draft it from an approved Workstream 9 run rather than typing it.",
    fields: [
      F("client", "Client / organisation", "text", { required: true }),
      F("project", "Project / site", "text", { required: true }),
      F("handover", `Information handover date — the issue date is ${DIAGNOSTIC_WORKING_DAYS} working days after this`, "date", { required: true }),
      F("basis", "Basis of preparation", "textarea", { placeholder: "Information relied on, and what was not provided" }),
      F("findings", "Requirements summary in one paragraph", "textarea", { required: true }),
      ...SITEREQ_SECTIONS.map(([id, label], i) => F(id, `${i + 1}. ${label}`, "textarea")),
      F("appendix", "Appendix A — requirement traceability and open items", "textarea", {
        placeholder: "Every requirement traced to its source, and everything that must close before issue",
      }),
    ],
  },
  {
    id: "requirements", prefix: "ERQ", name: "Employer's Requirements",
    documentTitle: "Employer's Requirements",
    description: "What the client requires, in a form a supplier can price and be held to. The output of the paid requirements engagement, and the document every tender return is measured against.",
    fields: [
      F("client", "Client", "text", { required: true }),
      F("project", "Project / scope", "text", { required: true }),
      F("package", "Package reference and title", "text", { placeholder: "e.g. P2 — Modular accommodation" }),
      F("purpose", "Purpose of this package", "textarea", { required: true, placeholder: "What the client is buying and why. One paragraph a supplier's estimator reads first." }),
      F("scope", "Scope of works — what is included", "textarea", { required: true }),
      F("excluded", "Expressly excluded — and which package holds it", "textarea", { required: true, placeholder: "The half that prevents disputes. Every exclusion names the package or party that does hold it, or it is a gap rather than an exclusion." }),
      F("interfaces", "Interfaces with other packages", "textarea", { required: true, placeholder: "Each interface, the other party, what is handed over, in what state, and who certifies it." }),
      F("performance", "Performance requirements", "textarea", { placeholder: "What the thing must do, stated so it can be measured on completion rather than argued about." }),
      F("standards", "Standards, statutory and regulatory requirements", "textarea"),
      F("programme", "Programme requirements and key dates", "textarea"),
      F("siteinfo", "Site information provided, and its status", "textarea", { placeholder: "What is given, its revision, and expressly what is not provided — an assumption the supplier is permitted to make is cheaper than a risk they price." }),
      F("clientprov", "Client-provided items and free issue", "textarea"),
      F("quality", "Quality, inspection and handover requirements", "textarea"),
      F("hse", "Health, safety and environmental requirements", "textarea"),
      F("commercial", "Commercial requirements", "textarea", { placeholder: "Contract form, payment terms, retention, bonds, insurances, liquidated damages, price basis and what is fixed against what is remeasured." }),
    ],
  },
  {
    id: "itt", prefix: "ITT", name: "Invitation to Tender — instructions to tenderers",
    documentTitle: "Invitation to Tender",
    description: "The instructions half of the tender pack: what to return, by when, in what form, and exactly how it will be evaluated. Published weightings are what make an award defensible.",
    fields: [
      F("client", "Client", "text", { required: true }),
      F("project", "Project / scope", "text", { required: true }),
      F("package", "Package reference and title", "text"),
      F("returnBy", "Tender return date", "date", { required: true }),
      F("clarifyBy", "Clarification deadline", "date"),
      F("validity", "Tender validity period", "text", { placeholder: "e.g. 90 days from the return date" }),
      F("contract", "Contract to be entered into", "textarea", { required: true, placeholder: "The form, the amendments, and where the conditions can be read. A supplier pricing an unknown contract prices a risk premium." }),
      F("returns", "What must be returned", "textarea", { required: true, placeholder: "Every schedule, numbered, with the format required. A return that is hard to compare is a return that gets marked down." }),
      F("evaluation", "How tenders will be evaluated", "textarea", { required: true, placeholder: "Criteria and weightings, published. Say how price is scored against quality — the method, not just the split." }),
      F("clarifications", "Clarification procedure", "textarea", { placeholder: "How questions are asked, and that answers go to every tenderer. Anything else is not a competition." }),
      F("conduct", "Conduct of the tender", "textarea", { placeholder: "Confidentiality, canvassing, collusion, tender costs, and the client's right not to award." }),
      F("note", "Anything specific to this tender", "textarea"),
    ],
  },
  {
    id: "capability", prefix: "CAP", name: "Capability statement (selection stage)",
    documentTitle: "Statement of capability",
    description: "The answer to a PQQ, DPS selection questionnaire or ITT capability section, structured so the company's position and the individual's experience can never be confused. Refuses to generate with an unfilled placeholder in it, or with delivery experience claimed for the company.",
    fields: [
      F("client", "Buyer / framework being answered", "text", { required: true, placeholder: "e.g. CHIC Development DPS — Right to Participate" }),
      F("project", "Reference or lot", "text", { placeholder: "The buyer's reference for this submission" }),
      F("companyPosition", "The company — what it is, plainly", "textarea", {
        required: true,
        placeholder: "Incorporation, what ETABLIX does, and what it does not yet hold. Say it straight; a buyer respects a new company that is honest far more than one that is vague.",
      }),
      F("insurance", "Insurance position", "textarea", { placeholder: "What is held, what is being placed, and by when. Never state cover that is not in force." }),
      F("accreditations", "Accreditations and memberships", "textarea", { placeholder: "Only what is genuinely held. \u201CPending\u201D or \u201Cin progress with a target date\u201D is an acceptable answer. A claimed accreditation that is checked is not." }),
      F("person1Name", "Key person 1 — name and role in ETABLIX", "text", { required: true }),
      F("person1Exp", "Key person 1 — relevant experience", "textarea", {
        required: true,
        placeholder: "Written as the individual's experience: role held, employer, what they were responsible for, scale. This is the substance of the submission.",
      }),
      F("person2Name", "Key person 2 — name and role", "text"),
      F("person2Exp", "Key person 2 — relevant experience", "textarea"),
      F("method", "How ETABLIX would deliver this scope", "textarea", {
        required: true,
        placeholder: "The method, drawing on the experience above. This is where a new company competes on equal terms — the approach is assessed, not the trading history.",
      }),
      F("capacity", "Capacity and resourcing for this contract", "textarea", { placeholder: "Who does the work, what is retained or subcontracted, and how it scales. Honest capacity beats overstated capacity at the first contract review." }),
      F("declare", "What is declared rather than claimed", "textarea", {
        placeholder: "The gaps you are telling them about before they find them: trading history, accounts, references. Declaring a weakness costs a few marks; concealing one that is then discovered costs the framework.",
      }),
    ],
  },
  {
    id: "inforequest", prefix: "IRQ", name: "Diagnostic information request",
    documentTitle: "Site Systems Diagnostic — information request",
    description: "What the client sends before the ten working days start, and in what format. Issue this the moment a diagnostic is agreed: the clock starts when the last item lands, and a drawing sent in the wrong format is the difference between reading it and guessing at it.",
    fields: [
      F("client", "Client / organisation", "text", { required: true }),
      F("project", "Project / site", "text", { required: true }),
      F("contact", "Their contact — name and role", "text"),
      F("returnBy", "Requested by", "date"),
      F("note", "Anything specific to this engagement (optional)", "textarea"),
    ],
  },
  {
    id: "specimen", prefix: "SPEC", name: "Diagnostic specimen extract (client-safe)",
    // What the picker calls it is internal shorthand; what the reader sees is not.
    documentTitle: "Site Systems Diagnostic — illustrative extract",
    description: "An illustrative extract for a prospective client: the findings paragraph, two sections in full, and a contents list of the rest. Watermarked SPECIMEN on every page and labelled as a worked example ETABLIX has not delivered — so it can never be mistaken for real client work.",
    fields: [
      F("project", "Illustrative project name", "text", { required: true, placeholder: "Worked example — keep it obviously illustrative" }),
      F("findings", "Findings in one paragraph", "textarea", { required: true }),
      F("s3", "Shown in full — Supplier-interface matrix", "textarea", { required: true }),
      F("s7", "Shown in full — Mobilisation constraints (the consent chain)", "textarea", { required: true }),
      F("note", "Closing note to the reader (optional)", "textarea"),
    ],
  },
  {
    id: "invoice", prefix: "INV", name: "Invoice",
    description: "VAT-aware sales invoice with automatic numbering, reverse-charge wording and your bank details.",
    fields: [
      F("client", "Client / company", "text", { required: true }),
      F("clientAddress", "Client address", "textarea"),
      F("clientRef", "Client reference / PO", "text"),
      F("project", "Project / engagement", "text", { required: true }),
      F("vatMode", "VAT treatment", "select", { options: VAT_MODES.map((v) => v.id), labels: VAT_MODES.map((v) => v.label) }),
      LINES("Invoice lines (description · qty · rate)"),
      F("notes", "Notes (optional)", "textarea"),
    ],
  },
  {
    id: "application", prefix: "APP", name: "Payment application",
    description: "Interim application for payment: gross valuation to date, less previously certified, giving the sum applied for.",
    fields: [
      F("client", "Client / company", "text", { required: true }),
      F("project", "Project / contract", "text", { required: true }),
      F("period", "Valuation period (e.g. 2026-09)", "text", { required: true }),
      F("applicationNo", "Application number (e.g. 04)", "text"),
      LINES("Valuation build-up (item · qty/% · value)"),
      F("previouslyCertified", "Less previously certified (£)", "number"),
      F("vatMode", "VAT treatment", "select", { options: VAT_MODES.map((v) => v.id), labels: VAT_MODES.map((v) => v.label) }),
      F("notes", "Basis of valuation / notes", "textarea"),
    ],
  },
  {
    id: "quotation", prefix: "QUO", name: "Fee quotation / proposal",
    description: "Advisory or integrator fee proposal with scope, fees, assumptions and 30-day validity.",
    fields: [
      F("client", "Client / company", "text", { required: true }),
      F("contact", "Addressee", "text"),
      F("project", "Engagement / project", "text", { required: true }),
      // THE LIST IS THE CONTROL, NOT A NOTE SOMEBODY HAS TO REMEMBER.
      //
      // A fee quotation is an offer in writing, and this dropdown used to
      // carry a hard-coded list of all three models — so a model that was
      // shut could be quoted to a client from a screen, by anybody, in one
      // click. The options now come from the offerable list in
      // shared/constants.js, so a model that is shut disappears from here
      // the moment the flag moves, and a model that opens reappears. Model
      // C opened on 22 December 2026 with delivery from 4 January 2027 and
      // is in this dropdown again because the flag says so, not because
      // anybody edited this line.
      F("model", "Delivery model", "select", { options: OFFERABLE_MODELS.map(deliveryModelLabel) }),
      LINES("Scope & fees (deliverable · qty · fee)"),
      F("assumptions", "Assumptions & exclusions", "textarea"),
      F("validityDays", "Validity (days)", "number", { placeholder: "30" }),
    ],
  },
  {
    id: "po", prefix: "PO", name: "Purchase order / subcontract order",
    description: "Supplier order with compliant 30-day payment terms — never pay-when-paid — and CIS wording.",
    fields: [
      F("supplier", "Supplier", "text", { required: true }),
      F("supplierAddress", "Supplier address", "textarea"),
      F("project", "Project / site", "text", { required: true }),
      F("package", "Package / scope title", "text", { required: true }),
      LINES("Order lines (description · qty · rate)"),
      F("startDate", "Commencement", "date"),
      F("cis", "CIS applies to labour elements", "select", { options: ["yes", "no"], labels: ["Yes — CIS deduction per verification", "No — materials / plant / exempt"] }),
      F("notes", "Special conditions (optional)", "textarea"),
    ],
  },
  {
    id: "notice", prefix: "PN", name: "Payment / pay-less notice",
    description: "HGCRA 1996-compliant notice: the notified sum, its basis, and the amount proposed to be paid.",
    fields: [
      F("supplier", "To (supplier / payee)", "text", { required: true }),
      F("project", "Project / contract", "text", { required: true }),
      F("applicationRef", "Against application ref", "text", { required: true }),
      F("noticeType", "Notice type", "select", { options: ["payment", "payless"], labels: ["Payment notice (s.110A)", "Pay-less notice (s.111)"] }),
      F("appliedSum", "Sum applied for (£)", "number", { required: true }),
      F("notifiedSum", "Sum considered due — the notified sum (£)", "number", { required: true }),
      F("basis", "Basis of calculation", "textarea", { required: true }),
      F("dueDate", "Payment due date", "date"),
      F("finalDate", "Final date for payment", "date"),
    ],
  },
  {
    id: "variation", prefix: "VAR", name: "Variation instruction",
    description: "Instructed change with cost and programme effect, priced through the change process — contingency drawdown documented, never silent.",
    fields: [
      F("party", "To (client or supplier)", "text", { required: true }),
      F("project", "Project / contract", "text", { required: true }),
      F("title", "Variation title", "text", { required: true }),
      F("description", "Description of change", "textarea", { required: true }),
      LINES("Cost build-up (item · qty · value)"),
      F("programmeEffect", "Programme effect", "textarea"),
      F("contingency", "Drawn against contingency risk item (ref, if applicable)", "text"),
    ],
  },
  {
    id: "report", prefix: "RPT", name: "Weekly client report",
    description: "One-page client report: progress, services status, interfaces, risks and decisions needed.",
    fields: [
      F("client", "Client", "text", { required: true }),
      F("project", "Project / site", "text", { required: true }),
      F("weekEnding", "Week ending", "date", { required: true }),
      F("progress", "Progress this week", "textarea", { required: true }),
      F("services", "Service status (welfare, power, water, security, accommodation…)", "textarea"),
      F("interfaces", "Interface & constraint items", "textarea"),
      F("risks", "Risks & lookahead", "textarea"),
      F("decisions", "Decisions needed from the client", "textarea"),
    ],
  },
];

router.get("/templates", requireAuth, deliveryFinance, (req, res) =>
  res.json({ templates: TEMPLATES.map(({ id, prefix, name, description, fields }) => ({ id, prefix, name, description, fields })) })
);

// ---------------------------------------------------------------- generation

/**
 * The next document number in a series.
 *
 * The counter lives in settings, and settings and documents are two rows
 * in the same file: restore one from a backup taken a moment before the
 * other and the counter can sit behind the documents already issued. A
 * repeated invoice number is not a cosmetic fault — it is two different
 * invoices with one identity in the client's ledger and ours.
 *
 * So the counter is never trusted on its own. It is raised to the
 * highest number already issued in the series before it is incremented,
 * which makes the documents themselves the record and the counter merely
 * the fast path.
 */
export function nextNumber(prefix) {
  const counters = { ...(getSettings().doc_counters || {}) };
  const year = new Date().getFullYear();
  const key = `${prefix}-${year}`;
  const re = new RegExp(`^${prefix}-${year}-(\\d+)$`);
  const highest = collection("documents").reduce((mx, d) => {
    const m = re.exec(String(d.number || ""));
    return m ? Math.max(mx, Number(m[1])) : mx;
  }, 0);
  counters[key] = Math.max(counters[key] || 0, highest) + 1;
  saveSettings({ doc_counters: counters });
  return `${prefix}-${year}-${String(counters[key]).padStart(3, "0")}`;
}

function cleanLines(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 40)
    .map((l) => ({ description: clampStr(l.description, 240), qty: toNum(l.qty) || 1, rate: toNum(l.rate) }))
    .filter((l) => l.description);
}

/** The issuable parts of a pack, or null for a document issued whole. */
function partsOf(template, data) {
  const tpl = TEMPLATES.find((x) => x.id === template);
  if (!tpl?.parts) return null;
  return tpl.sections.map(([sid, label], i) => ({
    part: i + 1, label, empty: !String(data?.[sid] || "").trim(),
  }));
}

router.get("/", requireAuth, deliveryFinance, (req, res) =>
  res.json({
    documents: [...collection("documents")].reverse().map(({ data, ...meta }) => ({
      ...meta,
      // A diagnostic waiting for its date is the one thing about a
      // document you need to know without opening it.
      release: data?.dueDate ? { ...releaseStatus(data.dueDate), dueDate: data.dueDate, assured: data.datesAssured !== false } : null,
      // A pack is issued as separate files, so the register carries the
      // parts. Without them the only link is to the bound pack and the
      // separate files are a feature only their author can reach.
      parts: partsOf(meta.template, data),
    })),
  })
);


/**
 * The naming rule, enforced rather than remembered.
 *
 * The Commercial Playbook flags two phrases that must never reach a
 * client document. "Principal Service Contractor" collides with
 * "Principal Contractor", a defined CDM 2015 role carrying specific
 * health-and-safety duties — taking those duties must be an explicit,
 * priced, insured decision, never an accident of branding. And ETABLIX
 * describing itself as a main contractor is simply untrue: we own the
 * temporary site environment around the permanent works, not the works.
 *
 * Both are blocked at generation, because a document is the point at
 * which a drafting slip becomes a representation to a client.
 *
 * Only self-description is caught. "Your main contractor", "the
 * appointed principal contractor" and duty-allocation wording all
 * describe other parties correctly and pass through untouched.
 */
const NAMING_RULES = [
  {
    test: /principal\s+service\s+contractor/i,
    message:
      'Use "Prime Service Contractor", never "Principal Service Contractor" — it collides with the CDM 2015 Principal Contractor role, which carries health-and-safety duties ETABLIX takes only by explicit, priced and insured appointment.',
  },
  {
    test: /\b(?:we|etablix|jnn\s+global(?:\s+ltd)?)\s+(?:are|is|acts?\s+as|will\s+act\s+as|shall\s+act\s+as|operates?\s+as)\s+(?:the\s+|a\s+)?(?:main|principal)\s+contractor\b/i,
    message:
      "This describes ETABLIX as the main or principal contractor. ETABLIX delivers the site-services scope around the permanent works and is neither by default — say what we actually are, or name the party that holds the role.",
  },
];

/** Returns the first naming-rule breach across every text field, or null. */
/**
 * The two ways a capability statement destroys a company.
 *
 * The first is a placeholder that goes out unfilled. "[TO SUPPLY]" in a
 * PQQ is worse than a gap you declared, because it says nobody read the
 * document before sending it.
 *
 * The second is worse and quieter: claiming as the company's what is
 * actually an individual's. A new company saying "our Director led the
 * procurement of X" is normal, verifiable and expected at selection
 * stage. The same company saying "we delivered X" is not true, and one
 * checked reference ends both the bid and the relationship. The template
 * keeps the two apart by structure; this keeps them apart by refusal.
 */
const COMPANY_CLAIM =
  /\b(?:etablix|jnn\s+global(?:\s+ltd)?|we|our\s+company|the\s+company)\s+(?:has\s+|have\s+|had\s+)?(?:successfully\s+)?(?:delivered|completed|constructed|built|managed|operated|ran|executed)\b/i;

function capabilityBreach(data, templateId) {
  if (templateId !== "capability") return null;
  for (const [key, value] of Object.entries(data)) {
    if (typeof value !== "string" || !value) continue;
    if (/\[TO SUPPLY\]|\[TBC\]|\bXXX\b/i.test(value)) {
      return `"${key}" still contains a placeholder. Fill it or delete the sentence — an unfilled bracket in a submission says nobody read it before sending.`;
    }
    // The personnel-experience fields are meant to describe an individual.
    if (COMPANY_CLAIM.test(value) && !/^(company|insurance|accred)/i.test(key)) {
      return (
        "This claims delivery experience for ETABLIX rather than for a named individual. " +
        "The company was incorporated recently and has no project record of its own; the experience belongs to the person who holds it. " +
        'Write it as "Our Director, [name], led …" — that is a normal, verifiable answer at selection stage. "We delivered …" is not, and a single checked reference ends the bid.'
      );
    }
  }
  return null;
}

/**
 * A DELIVERY MODEL THE COMPANY CANNOT STAND BEHIND, REFUSED AT THE ROUTE.
 *
 * A dropdown is not a control: the endpoint accepts whatever is posted to it,
 * and a fee quotation is an offer in writing. So whatever the dropdown shows,
 * a quotation naming a model whose `offerable` flag is false offers something
 * the company has decided it will not perform, and it is refused here.
 *
 * Refused here, with the reason on the screen, rather than warned about: the
 * day that matters is the day somebody is quoting under pressure, and that is
 * exactly the day a warning gets clicked through.
 *
 * It is keyed off the model record, not off the words. All three models are
 * offerable as at 22 December 2026, so this refuses nothing today — and that
 * is the point: it is the seam that makes closing a model one edit in
 * shared/constants.js rather than an edit here, in the dropdown above, and on
 * every page that names it.
 *
 * It reads the delivery-model FIELD only, not every paragraph on the document.
 * That is deliberate: the field is the declaration, and a sentence elsewhere
 * saying "this is not a prime appointment" is correct writing rather than a
 * breach. The words are left to a person; the declaration is not.
 */
function deliveryModelBreach(data) {
  const named = String(data?.model || "").trim();
  if (!named) return null;
  const hit = DELIVERY_MODELS.find(
    (m) => named === deliveryModelLabel(m) ||
           new RegExp(`\\b${m.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(named),
  );
  if (!hit || hit.offerable) return null;
  return (
    `This document names ${deliveryModelLabel(hit)}, which is not open for appointment. ` +
    `${hit.notOfferableBecause} ` +
    `Quote ${OFFERABLE_MODELS.map(deliveryModelLabel).join(" or ")} instead. ` +
    "The model may be described and planned for internally; it may not be offered to a client until cover exists that answers it."
  );
}

function namingBreach(data) {
  for (const value of Object.values(data)) {
    if (typeof value !== "string" || !value) continue;
    for (const rule of NAMING_RULES) {
      if (rule.test.test(value)) return rule.message;
    }
  }
  // Line descriptions are text a person types too.
  for (const line of data.lines || []) {
    for (const rule of NAMING_RULES) {
      if (rule.test.test(String(line.description || ""))) return rule.message;
    }
  }
  return null;
}

/**
 * The draft behind "Draft from an approved agent run".
 *
 * Only an approved run is offered: the agent drafts, a competent person
 * approves, and only then does it become a document ETABLIX would put
 * its name on. The reply is a draft, not a document — the person still
 * reviews every section and presses Generate.
 */
router.get("/from-run/:id", requireAuth, deliveryFinance, (req, res) => {
  const run = collection("agentTasks").find((r) => r.id === req.params.id);
  if (!run) return res.status(404).json({ error: "Run not found." });
  // Two pipeline agents now produce a twelve-section deliverable, and each
  // drafts into its own template. Hardcoding the diagnostic here would have
  // made Workstream 9's £14,000–£45,000 package a retyping exercise.
  const draft = PIPELINE_DOCUMENTS[run.agent];
  if (!draft) {
    return res.status(400).json({ error: "This agent does not produce a document. Only the pipeline agents do." });
  }
  if (run.status !== "approved") {
    return res.status(409).json({
      error: "This run has not been approved yet. Approve it in Organisation first — an unreviewed run does not become an issued report.",
    });
  }

  const { data, missing, matched } = draft.split(run.output);

  /**
   * What would block issuing this, said at DRAFT time.
   *
   * The gate itself refuses at the mint, which is the right place for a
   * refusal. It is the wrong place for the first mention: somebody who learns
   * at four o'clock that a challenge is needed has lost the afternoon they
   * needed to run it. So the draft carries the same verdict, and a screen can
   * say "this needs a challenge before it can be issued" while there is still
   * time to do something about it.
   */
  const issue = issueState(draft.template, req.query.challengeRunId || null, run.id);

  // ?template=specimen — the same run, cut down to the client-safe extract
  // that goes on the website and into a pitch: the findings paragraph, the
  // supplier-interface matrix and the mobilisation constraints in full, and
  // a contents list of the other ten.
  //
  // THE CLIENT AND PROJECT NAMES ARE DELIBERATELY NOT CARRIED ACROSS. A
  // specimen is a marketing document, and the one way it can do real damage
  // is by naming a real engagement — construction is small enough that a
  // project is identifiable from its constraints alone, so the name is
  // typed by a person who has decided the extract is safe to publish, not
  // inherited from a run.
  if (req.query.template === "specimen" && run.agent === "diagnostic") {
    const shown = SPECIMEN_SECTIONS.filter((id) => data[id]);
    return res.json({
      template: "specimen",
      runTitle: run.title,
      matched: shown.length + (data.findings ? 1 : 0),
      missing: [
        ...(data.findings ? [] : ["Findings in one paragraph"]),
        ...SPECIMEN_SECTIONS.filter((id) => !data[id]).map(
          (id) => `${DIAGNOSTIC_SECTIONS.findIndex(([x]) => x === id) + 1}. ${DIAGNOSTIC_SECTIONS.find(([x]) => x === id)[1]}`
        ),
      ],
      specimenWarning:
        "The project name is blank on purpose. A specimen is published, so it must name an illustrative project, never a real engagement — " +
        "read the three sections through and remove any client name, site name, supplier name or figure that identifies a real project before you generate it.",
      data: {
        project: "",
        findings: data.findings || "",
        s3: data.s3 || "",
        s7: data.s7 || "",
      },
    });
  }

  res.json({
    // What blocks issuing this, said at DRAFT time rather than at the mint.
    issue,
    template: draft.template,
    // THE RUN ID TRAVELS WITH THE DRAFT.
    //
    // It did not, and the consequence only showed up when a numbered report
    // went missing: a document carried no link back to the run it was drafted
    // from, so nothing could answer "can this be recreated" — and the answer
    // was always yes, because the run and its pack are untouched by anything
    // that happens to the document. It is also the provenance a client is
    // entitled to ask about a paid deliverable: which run produced this.
    runId: run.id,
    runTitle: run.title,
    matched,
    missing,
    data: {
      ...data,
      // The engine's own reconciliation, printed on the pack rather than the
      // model's claim about it. A pack whose issue certificate says it was
      // checked, checked by nobody, is worse than one that says nothing.
      ...(run.packCheck ? { packStatement: packStatement(run.packCheck) } : {}),
      // The bid's own completeness check, printed in the bid file rather than
      // left in the run notes — so it is on the record that the submission
      // was checked before it was sent, and by what.
      // The registers against the price, printed alongside it on the same
      // reasoning. A bid file that states its submission was complete and
      // says nothing about whether the risk allowances are in the estimate
      // has certified the easier of the two things.
      ...(run.bidCheck
        ? {
            packStatement: run.estimateCrossCheck
              ? `${bidStatement(run.bidCheck)} ${estimateCrossStatement(run.estimateCrossCheck)}.`
              : bidStatement(run.bidCheck),
          }
        : {}),
      // The month's payment reconciliation, printed on the certificate so the
      // client can see that the money was checked and against what.
      ...(run.controlCheck ? { packStatement: controlStatement(run.controlCheck) } : {}),
      // The register's continuity result, printed on the certificate so a
      // reader can see that nothing was lost since the last issue.
      ...(run.interfaceCheck ? { packStatement: interfaceStatement(run.interfaceCheck) } : {}),
      ...(run.challengeCheck ? { packStatement: challengeStatement(run.challengeCheck) } : {}),
      project: String(run.inputs?.project || run.title || "").slice(0, 300),
      client: String(run.inputs?.client || "").slice(0, 300),
      // The date the ten days run from, captured when the engagement
      // started rather than remembered when the report is issued.
      handover: String(run.inputs?.handover || "").slice(0, 10),
      basis: basisFromRun(run),
    },
  });
});

/**
 * What the report was prepared from — assembled from the run itself
 * rather than typed, so the basis of preparation records the documents
 * that were actually read and names the fields that were left empty.
 */
function basisFromRun(run) {
  const brief = AGENT_BRIEFS.diagnostic;
  const supplied = [];
  const notSupplied = [];
  for (const f of brief?.fields || []) {
    // The client and project names identify the report; they are not
    // information it was prepared from.
    if (f.type !== "textarea") continue;
    const v = String(run.inputs?.[f.name] || "").trim();
    const label = f.label.split(" — ")[0];
    (v ? supplied : notSupplied).push(label);
  }
  const files = (run.sources || []).filter((f) => !f.error).map((f) => f.name);
  const parts = [];
  if (supplied.length) parts.push(`Prepared from the information supplied by the client: ${supplied.join(", ")}.`);
  if (files.length) parts.push(`Documents read in full: ${files.join(", ")}.`);
  if (notSupplied.length) parts.push(`Not provided, and therefore not relied on: ${notSupplied.join(", ")}.`);
  parts.push(
    "No site visit was undertaken. Where documents contradicted one another the contradiction is reported rather than resolved. Every load, ratio, rate and duration is a first-pass planning figure requiring validation by a competent person before use."
  );
  return parts.join(" ");
}

router.post("/generate", requireAuth, deliveryFinance, (req, res) => {
  const tpl = TEMPLATES.find((t) => t.id === req.body?.template);
  if (!tpl) return res.status(400).json({ error: "Unknown template." });
  const input = req.body.data || {};
  for (const f of tpl.fields) {
    if (f.required && f.type !== "lines" && !clampStr(input[f.name])) {
      return res.status(400).json({ error: `"${f.label}" is required.` });
    }
  }
  const data = {};
  for (const f of tpl.fields) {
    if (f.type === "lines") data.lines = cleanLines(input.lines);
    else if (f.type === "number") data[f.name] = toNum(input[f.name]);
    else data[f.name] = clampStr(input[f.name], f.type === "textarea" ? 4000 : 300);
  }
  const breach = namingBreach(data) || capabilityBreach(data, tpl.id) || deliveryModelBreach(data);
  if (breach) return res.status(400).json({ error: breach });

  // The ten working days are the promise, so the date is computed once
  // from the handover and carried on the document. Recomputing it later
  // would let a slipped handover quietly move a date the client was
  // already given.
  if (tpl.id === "diagnostic" && data.handover) {
    const dates = diagnosticDates(data.handover);
    if (!dates) return res.status(400).json({ error: "The information handover date is not a date." });
    data.dueDate = dates.due;
    data.promisedDays = dates.days;
    data.datesAssured = dates.assured;
  }

  // Where the draft came from an agent run, record which one. Optional
  // because most templates — invoices, orders, notices — have no run behind
  // them, and validated because a runId nobody checked is worse than none:
  // it would assert a provenance that does not exist.
  let runId = null;
  if (req.body?.runId) {
    const run = collection("agentTasks").find((r) => r.id === String(req.body.runId));
    if (!run) return res.status(400).json({ error: "That run does not exist, so the document cannot claim to come from it." });
    if (run.status !== "approved") return res.status(409).json({ error: "That run is not approved, so it cannot produce an issued document." });
    runId = run.id;
  }

  // THE ISSUE GATE. A bid file is not numbered until an independent
  // challenge has run, been approved, passed its own check and left no
  // critical finding open. Refused here rather than warned about on the
  // screen: a control that can be walked past at four o'clock on the day of
  // the deadline is not a control.
  const gate = mayIssue({ template: tpl.id, challengeRunId: req.body?.challengeRunId, sourceRunId: runId });
  if (!gate.ok) {
    return res.status(409).json({ error: gate.say, gate: { reason: gate.reason, detail: gate.detail || null } });
  }

  const number = nextNumber(tpl.prefix);
  const doc = insert("documents", {
    template: tpl.id,
    templateName: tpl.name,
    number,
    runId,
    title: data.project || data.client || data.supplier || tpl.name,
    party: data.client || data.supplier || data.party || "—",
    total: (data.lines || []).reduce((s, l) => s + l.qty * l.rate, 0),
    issuedBy: req.user.name,
    // The challenge that released it, kept on the document so the question
    // "was this reviewed" is answered by the record rather than by memory.
    challengeRunId: gate.required ? gate.challengeRunId : null,
    data,
  });
  res.status(201).json({
    document: { id: doc.id, number: doc.number, template: doc.template, runId: doc.runId, challengeRunId: doc.challengeRunId },
    challenge: gate.required ? { say: gate.say, findings: gate.findings, high: gate.high, stale: gate.stale } : null,
  });
});

/**
 * POST /:id/release — issue a diagnostic before the date the client was promised.
 *
 * The hold banner is worked out at render time from the due date, so it
 * removes itself on the day. That is right for the normal case and wrong
 * for the case where there is a real reason to go early: the only way to
 * send early was to send a document carrying "Internal review copy" and
 * hope the client did not read the red box.
 *
 * So early release is a deliberate act with a reason attached, and three
 * things about it are not negotiable:
 *
 *   - THE PROMISED DATE DOES NOT MOVE. The engagement was sold as ten
 *     working days from handover, and rewriting the due date would erase
 *     what the client was told. The date stays; the departure from it is
 *     recorded against it.
 *   - A reason is required, and it is stored. "Released early" with no
 *     reason is the same as nobody noticing.
 *   - It goes in the append-only ledger as well as on the document, because
 *     a record that lives only in a row somebody can edit is not a record.
 */
router.post("/:id/release", requireAuth, deliveryFinance, (req, res) => {
  const doc = collection("documents").find((x) => x.id === req.params.id);
  if (!doc) return res.status(404).json({ error: "Document not found." });
  if (doc.template !== "diagnostic") {
    return res.status(400).json({ error: "Only a diagnostic report is held to a promised issue date." });
  }
  if (doc.earlyRelease) {
    return res.status(400).json({ error: `This report was already released early on ${new Date(doc.earlyRelease.at).toLocaleDateString("en-GB")} by ${doc.earlyRelease.by}.` });
  }
  const dueDate = doc.data?.dueDate || "";
  const rel = dueDate ? releaseStatus(dueDate) : null;
  if (rel?.state !== "held") {
    return res.status(400).json({ error: "This report is not being held — its issue date has arrived, so it can be sent as it stands." });
  }
  const reason = String(req.body?.reason || "").trim().slice(0, 500);
  if (reason.length < 15) {
    return res.status(400).json({ error: "Give the reason for issuing before the promised date — at least a sentence. It is recorded on the document." });
  }

  const earlyRelease = {
    at: Date.now(),
    by: req.user.name,
    reason,
    // The promised date is kept ON the release record too, so the document
    // still evidences what was sold even if the data is edited later.
    promisedDate: dueDate,
    workingDaysEarly: rel.days,
  };
  update("documents", doc.id, { earlyRelease });
  recordLedger("document.released-early", doc.id, req.user.name,
    `${doc.number} issued ${rel.days} working day(s) before the promised date of ${dueDate}. Reason: ${reason}`);
  res.json({ document: { id: doc.id, number: doc.number, earlyRelease } });
});

/**
 * DELETE /:id — take a document out of the register.
 *
 * WRITTEN TO THE LEDGER, WITH THE PERSON WHO DID IT.
 *
 * This route was the only way a document could leave the register, and it
 * used to answer `{ deleted: true }` and record nothing. So when an issued,
 * numbered report went missing there was no way to establish whether it had
 * been deleted, by whom, or on what day — and the store carries an
 * append-only ledger for exactly that question.
 *
 * The reply now also says whether the document can be recreated for nothing.
 * A document is DERIVED from an agent run: the run and its pack are the
 * expensive part and they are untouched by this, so if the run is still
 * there the report can be re-minted at no cost. Answering that here means
 * the person who has just deleted something learns immediately whether it
 * mattered, rather than an hour later.
 */
router.delete("/:id", requireAuth, admin, (req, res) => {
  const doc = collection("documents").find((x) => x.id === req.params.id);
  if (!doc) return res.status(404).json({ error: "Document not found." });

  const run = doc.runId ? collection("agentTasks").find((r) => r.id === doc.runId) : null;
  const row = remove("documents", req.params.id, {
    by: req.user.name || req.user.email,
    why: String(req.body?.reason || "").slice(0, 200) || null,
  });

  recordLedger("document.deleted", doc.id, req.user.name || req.user.email,
    `${doc.number} (${doc.templateName || doc.template}) removed from the register. ` +
    (run ? `Run ${run.id} survives — it can be re-minted at no cost.` : "No surviving run: this cannot be re-minted."));

  res.json({
    deleted: true,
    number: row.number,
    // The recovery answer, given at the moment it is needed.
    remintable: Boolean(run),
    runId: run ? run.id : null,
    note: run
      ? "The agent run this was drafted from is still here, so the document can be drafted again at no cost from the approval queue."
      : "There is no surviving agent run for this document, so it cannot be drafted again.",
  });
});

// ------------------------------------------------------------------ rendering

/**
 * The heading a reader sees. Template names are written for the person
 * choosing one — "(client-safe)", "/ subcontract order" — which is the
 * wrong register for the top of an issued document, so a template may
 * carry its own reader-facing title.
 */
/**
 * What the machine check is called on the page it prints on.
 *
 * A tender pack's check says whether it may be ISSUED; a bid file's says
 * whether it is COMPLETE enough to be submitted. Printing "Issue check" at
 * the top of a bid file's completeness table would describe the opposite
 * direction of travel to the person reading it.
 */
function checkHeading(doc) {
  if (doc.template === "bidfile") return "Completeness check";
  if (doc.template === "control") return "Payment check";
  if (doc.template === "interfaces") return "Continuity check";
  if (doc.template === "challenge") return "Challenge check";
  return "Issue check";
}

function headingFor(doc) {
  const tpl = TEMPLATES.find((t) => t.id === doc.template);
  return tpl?.documentTitle || doc.templateName;
}

/**
 * A template that names its own heading has already said what the
 * document is; appending the project as well produces two em-dashes and
 * a sentence nobody wrote. The project stays in the meta table.
 */
function headingSuffix(doc) {
  const tpl = TEMPLATES.find((t) => t.id === doc.template);
  if (tpl?.documentTitle || !doc.data.project) return "";
  return " — " + esc(doc.data.project);
}

/**
 * Each pipeline agent's own split, bound to its own section list.
 *
 * The parse itself is in lib/sections.js because three things need it: the
 * document studio's draft, the client route's mint, and the tender pack's
 * scope-to-price reconciliation, which reads two sections out of a finished
 * run before anybody approves it.
 *
 * Binding each agent's section list HERE and not there is what stops a run
 * being split against the wrong product's sections — the splitter takes
 * sections by number, so the wrong content lands in the right fields and the
 * document looks entirely correct.
 */
export const splitDiagnostic = (output) => splitPipelineOutput(output, DIAGNOSTIC_SECTIONS);
export const splitSiteRequirements = (output) => splitPipelineOutput(output, SITEREQ_SECTIONS);
export const splitMobReview = (output) => splitPipelineOutput(output, MOBREVIEW_SECTIONS);
export const splitVillage = (output) => splitPipelineOutput(output, VILLAGE_SECTIONS);
export const splitTenderEval = (output) => splitPipelineOutput(output, PROCUREMENT_SECTIONS);
export const splitTenderPack = (output) => splitPipelineOutput(output, TENDERPACK_SECTIONS);
export const splitBidResponse = (output) => splitPipelineOutput(output, BIDRESPONSE_SECTIONS);
export const splitControlReport = (output) => splitPipelineOutput(output, CONTROLREPORT_SECTIONS);
export const splitInterfaceRegister = (output) => splitPipelineOutput(output, INTERFACEREGISTER_SECTIONS);
export const splitChallenge = (output) => splitPipelineOutput(output, CHALLENGE_SECTIONS);
export { splitPipelineOutput };

/**
 * Which document each pipeline agent's approved run becomes.
 *
 * One map, read by three things: the draft endpoint, the client route's mint,
 * and the run view — which offered "Draft as SSD report" and offered it only
 * for the diagnostic, so an approved £45,000 requirements package had no way
 * out of the run box except being retyped.
 */
export const PIPELINE_DOCUMENTS = {
  diagnostic: { template: "diagnostic", prefix: "SSD", label: "SSD report", split: splitDiagnostic },
  "site-requirements": { template: "sitereq", prefix: "SMR", label: "SMR package", split: splitSiteRequirements },
  "mobilisation-review": { template: "mobreview", prefix: "MRR", label: "MRR review", split: splitMobReview },
  "village-requirements": { template: "village", prefix: "WVR", label: "WVR package", split: splitVillage },
  procurement: { template: "tendereval", prefix: "TEV", label: "TEV report", split: splitTenderEval },
  "tender-pack": { template: "ittpack", prefix: "ITT", label: "ITT pack", split: splitTenderPack },
  bid: { template: "bidfile", prefix: "BID", label: "bid file", split: splitBidResponse },
  controls: { template: "control", prefix: "MCR", label: "monthly control report", split: splitControlReport },
  design: { template: "interfaces", prefix: "IFR", label: "interface register", split: splitInterfaceRegister },
  challenge: { template: "challenge", prefix: "CHR", label: "challenge report", split: splitChallenge },
};

/** The same map without the parser, for anything that only needs to say so. */
export const documentForAgent = (agentId) => {
  const d = PIPELINE_DOCUMENTS[agentId];
  return d ? { template: d.template, prefix: d.prefix, label: d.label } : null;
};

/** Rendered documents open in a new tab, so auth arrives as ?token=. */
function tokenAuth(req, res, next) {
  const payload = sessionFromQuery(req.query.token || "");
  if (!payload) return res.status(401).send("Authentication required.");
  if (!ACCESS.DELIVERY_FINANCE.includes(payload.role)) return res.status(403).send("Insufficient permissions.");
  req.user = payload;
  next();
}

const vatBlock = (mode, net) => {
  if (mode === "reverse") {
    // HMRC requires the invoice to state the VAT the customer must
    // account for, or the rate. Stating £0.00 alone leaves the client's
    // bookkeeper to work out the number, which is where it gets worked
    // out wrongly.
    const due = net * 0.2;
    return {
      rows: `<tr><td colspan="3" class="tr">VAT @ 20% — reverse charge, not charged by us</td><td class="tr">${money(0)}</td></tr>`,
      total: net,
      note: `Domestic reverse charge: customer to account for the VAT to HMRC. VAT of ${money(due)} at 20% is due on this supply and is not included in the total above. VAT Act 1994 s.55A applies.`,
    };
  }
  if (mode === "standard") {
    const vat = net * 0.2;
    return { rows: `<tr><td colspan="3" class="tr">VAT @ 20%</td><td class="tr">${money(vat)}</td></tr>`, total: net + vat, note: "" };
  }
  return { rows: "", total: net, note: "" };
};

const linesTable = (lines, cols = ["Description", "Qty", "Rate", "Amount"]) => {
  const rows = lines
    .map((l) => `<tr><td>${esc(l.description)}</td><td class="tr">${l.qty}</td><td class="tr">${money(l.rate)}</td><td class="tr">${money(l.qty * l.rate)}</td></tr>`)
    .join("");
  return { html: `<table class="lines"><thead><tr>${cols.map((c, i) => `<th${i ? ' class="tr"' : ""}>${c}</th>`).join("")}</tr></thead><tbody>${rows}</tbody>`, net: lines.reduce((s, l) => s + l.qty * l.rate, 0) };
};

const para = (label, text) => (text ? `<div class="blk"><h3>${label}</h3><p>${esc(text).replace(/\n/g, "<br>")}</p></div>` : "");


/**
 * Render an agent's section text as document HTML.
 *
 * Agent output is prose with markdown-ish tables and bullets. Dropping it
 * into a <p> would waste the structure the agent was told to produce, so
 * pipe tables become real tables, dashes become lists, and everything is
 * escaped first — this text originates from a model and is never trusted
 * as markup.
 */
function richText(text) {
  const src = String(text || "").replace(/\r\n/g, "\n").trim();
  if (!src) return "";
  const out = [];
  const lines = src.split("\n");
  let i = 0;

  /**
   * Escape first, then re-introduce the two marks an agent actually
   * emits. Every piece of text in this renderer goes through here —
   * cells and list items included — so bold never survives as literal
   * asterisks in one place while working in another.
   */
  const inline = (s) =>
    esc(s)
      .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
      .replace(/(^|[\s(])\*(\S(?:[^*]*\S)?)\*(?=[\s.,;:)]|$)/g, "$1<i>$2</i>");

  const isRow = (l) => l.trim().startsWith("|") && l.trim().endsWith("|");
  const cells = (l) => l.trim().slice(1, -1).split("|").map((c) => inline(c.trim()));
  const isDivider = (l) => /^\s*\|[\s:|-]+\|\s*$/.test(l);
  const isBullet = (l) => /^\s*(?:[-*\u2022]|\d+[.)])\s+/.test(l);
  // One and two hashes were not matched, and the agent writes every
  // top-level section title with them — "## 10. INDICATIVE COST
  // STRUCTURE", "## A · DOCUMENT RECONCILIATION LEDGER". They fell
  // through to the paragraph branch and appeared in the client's
  // document as literal hashes, which is the difference between a report
  // and a text file with a letterhead on it.
  const isHeading = (l) => /^\s*#{1,6}\s+\S/.test(l);
  const headingLevel = (l) => (l.match(/^\s*(#{1,6})/) || [, "###"])[1].length;

  while (i < lines.length) {
    const line = lines[i];

    if (isHeading(line)) {
      const level = headingLevel(line);
      const cls = level <= 2 ? "rt-h1" : "rt-h";
      out.push(`<h4 class="${cls}">${inline(line.replace(/^\s*#{1,6}\s+/, "").trim())}</h4>`);
      i += 1;
      continue;
    }

    if (isRow(line) && i + 1 < lines.length && isDivider(lines[i + 1])) {
      const head = cells(line);
      i += 2;
      const body = [];
      while (i < lines.length && isRow(lines[i])) { body.push(cells(lines[i])); i += 1; }
      out.push(
        `<table class="lines"><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>` +
          body.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("") +
          "</tbody></table>"
      );
      continue;
    }

    if (isBullet(line)) {
      const ordered = /^\s*\d+[.)]\s+/.test(line);
      const items = [];
      while (i < lines.length && isBullet(lines[i])) {
        const parts = [lines[i].replace(/^\s*(?:[-*\u2022]|\d+[.)])\s+/, "").trim()];
        i += 1;
        // A wrapped continuation line is part of the item above it, not a new paragraph.
        while (i < lines.length && lines[i].trim() && !isBullet(lines[i]) && !isRow(lines[i]) && !isHeading(lines[i]) && /^\s{2,}\S/.test(lines[i])) {
          parts.push(lines[i].trim());
          i += 1;
        }
        items.push(inline(parts.join(" ")));
      }
      out.push(`<${ordered ? "ol" : "ul"} class="rt">${items.map((t) => `<li>${t}</li>`).join("")}</${ordered ? "ol" : "ul"}>`);
      continue;
    }

    // A markdown rule carries no meaning once the text is sectioned, and
    // leaks as a literal "---" if left in.
    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { i += 1; continue; }

    if (!line.trim()) { i += 1; continue; }

    const para = [];
    while (i < lines.length && lines[i].trim() && !isRow(lines[i]) && !isBullet(lines[i]) && !isHeading(lines[i])) {
      para.push(lines[i].trim());
      i += 1;
    }
    out.push(`<p>${inline(para.join(" "))}</p>`);
  }
  return out.join("\n");
}

const section = (n, label, text) =>
  text ? `<div class="blk"><h3>${n} · ${label}</h3>${richText(text)}</div>` : "";

function renderBody(doc, part = null, { sample = false } = {}) {
  const d = doc.data;
  const b = billing();
  const t = (label, value) => (value ? `<tr><th>${label}</th><td>${esc(value)}</td></tr>` : "");

  if (doc.template === "invoice" || doc.template === "application") {
    const isApp = doc.template === "application";
    const { html, net } = linesTable(d.lines || []);
    const less = isApp ? toNum(d.previouslyCertified) : 0;
    const afterLess = net - less;
    const vat = vatBlock(d.vatMode, afterLess);
    const bank = b.accountNumber
      ? `<div class="blk"><h3>Payment</h3><p>${esc(b.accountName)}${b.bankName ? " · " + esc(b.bankName) : ""}<br>Sort code ${esc(b.sortCode)} · Account ${esc(b.accountNumber)}<br>Terms: ${b.paymentTermsDays} days from the due date. Please quote ${esc(doc.number)}.</p></div>`
      : `<div class="blk"><h3>Payment</h3><p>Terms: ${b.paymentTermsDays} days from the due date. Please quote ${esc(doc.number)}.</p></div>`;
    return `
      <table class="meta">${t("To", d.client)}${t("Address", d.clientAddress)}${t("Client ref / PO", d.clientRef)}${t("Project", d.project)}${isApp ? t("Valuation period", d.period) + t("Application no.", d.applicationNo) : ""}${b.vatNumber ? t("VAT no.", b.vatNumber) : ""}</table>
      ${html}
      <tfoot>
      <tr><td colspan="3" class="tr"><b>${isApp ? "Gross valuation to date" : "Net total"}</b></td><td class="tr"><b>${money(net)}</b></td></tr>
      ${isApp ? `<tr><td colspan="3" class="tr">Less previously certified</td><td class="tr">(${money(less)})</td></tr><tr><td colspan="3" class="tr"><b>Sum applied for (net)</b></td><td class="tr"><b>${money(afterLess)}</b></td></tr>` : ""}
      ${vat.rows}
      <tr class="grand"><td colspan="3" class="tr"><b>${isApp ? "Total applied for" : "Total due"}</b></td><td class="tr"><b>${money(vat.total)}</b></td></tr>
      </tfoot></table>
      ${vat.note ? `<p class="legalnote">${vat.note}</p>` : ""}
      ${isApp ? `<p class="legalnote">This application is made under the contract's payment provisions and s.110–113 of the Housing Grants, Construction and Regeneration Act 1996. In the absence of a valid payment or pay-less notice, the sum applied for becomes the notified sum.</p>` : ""}
      ${para("Notes", d.notes)}
      ${bank}`;
  }

  if (doc.template === "quotation") {
    const { html, net } = linesTable(d.lines || [], ["Deliverable", "Qty", "Fee", "Amount"]);
    return `
      <table class="meta">${t("To", d.contact ? `${d.contact}, ${d.client}` : d.client)}${t("Engagement", d.project)}${t("Delivery model", d.model)}</table>
      ${html}<tfoot><tr class="grand"><td colspan="3" class="tr"><b>Total fee (excl. VAT)</b></td><td class="tr"><b>${money(net)}</b></td></tr></tfoot></table>
      ${para("Assumptions & exclusions", d.assumptions)}
      <div class="blk"><h3>Validity & acceptance</h3><p>This proposal remains open for acceptance for ${toNum(d.validityDays) || 30} days from the date above. Fees are fixed for the defined scope; changes are priced through a documented change process before commitment. Acceptance in writing (email suffices) instructs commencement.</p></div>`;
  }

  if (doc.template === "po") {
    const { html, net } = linesTable(d.lines || []);
    return `
      <table class="meta">${t("Supplier", d.supplier)}${t("Address", d.supplierAddress)}${t("Project / site", d.project)}${t("Package", d.package)}${t("Commencement", d.startDate)}</table>
      ${html}<tfoot><tr class="grand"><td colspan="3" class="tr"><b>Order value (excl. VAT)</b></td><td class="tr"><b>${money(net)}</b></td></tr></tfoot></table>
      <div class="blk"><h3>Payment terms</h3><p>Payment is 30 days from the contractual due date, subject to completed work, evidence, acceptance and any valid notice. Applications by day 20 of each month with progress measurement, labour and plant records, delivery evidence, inspection records, updated programme, forecast-to-complete, change documentation, defect status, EVM coding and CIS/VAT information. Payment is made against certified, verified Earned Value — never bare invoices or self-declared percent-complete.</p></div>
      ${d.cis === "yes" ? `<p class="legalnote">CIS: labour elements are subject to deduction at the rate confirmed by HMRC verification. Provide your UTR and company registration before first payment.</p>` : ""}
      ${para("Special conditions", d.notes)}`;
  }

  if (doc.template === "notice") {
    const isPayless = d.noticeType === "payless";
    return `
      <table class="meta">${t("To", d.supplier)}${t("Project / contract", d.project)}${t("Against application", d.applicationRef)}${t("Payment due date", d.dueDate)}${t("Final date for payment", d.finalDate)}</table>
      <div class="blk"><h3>${isPayless ? "Pay-less notice — s.111 HGCRA 1996" : "Payment notice — s.110A HGCRA 1996"}</h3>
      <table class="meta">
      <tr><th>Sum applied for</th><td>${money(d.appliedSum)}</td></tr>
      <tr><th>${isPayless ? "Sum considered due at the date of this notice" : "The notified sum"}</th><td><b>${money(d.notifiedSum)}</b></td></tr>
      </table></div>
      ${para("Basis of calculation", d.basis)}
      <p class="legalnote">This notice is given under the contract and the Housing Grants, Construction and Regeneration Act 1996 (as amended). The sum stated will be paid on or before the final date for payment unless a further notice is validly given.</p>`;
  }

  if (doc.template === "variation") {
    const { html, net } = linesTable(d.lines || [], ["Cost item", "Qty", "Value", "Amount"]);
    return `
      <table class="meta">${t("To", d.party)}${t("Project / contract", d.project)}${t("Variation", d.title)}${t("Contingency ref", d.contingency)}</table>
      ${para("Description of change", d.description)}
      ${d.lines?.length ? html + `<tfoot><tr class="grand"><td colspan="3" class="tr"><b>Variation value (excl. VAT)</b></td><td class="tr"><b>${money(net)}</b></td></tr></tfoot></table>` : ""}
      ${para("Programme effect", d.programmeEffect)}
      <p class="legalnote">This instruction is issued through the contract change process. ${d.contingency ? "The value is drawn against the referenced joint risk-register item under the defined drawdown process." : "No contingency drawdown is made by this instruction."} Do not proceed beyond the instructed scope.</p>`;
  }

  if (doc.template === "diagnostic") {
    const rel = (d.dueDate && !sample) ? releaseStatus(d.dueDate) : null;
    // The banner is on the document itself, not only in the console,
    // because the way a report goes out early is that someone forwards
    // the PDF without looking at the console.
    // A deliberately released report shows the client nothing about the
    // hold. The record of it lives on the document row, in the engagement's
    // audit trail and in the append-only ledger — not in a red box the
    // client reads and draws their own conclusion from.
    const hold =
      rel?.state === "held" && !doc.earlyRelease
        ? `<div class="holdnote"><b>Do not issue before ${esc(humanDate(d.dueDate))}.</b> This engagement was sold as ${d.promisedDays || DIAGNOSTIC_WORKING_DAYS} working days from information handover on ${esc(humanDate(d.handover))}. ${rel.days} working day${rel.days === 1 ? "" : "s"} remain. Internal review copy.</div>`
        : "";
    return `
      ${hold}
      <table class="meta">${t("Client", d.client)}${t("Project / site", d.project)}${t("Site reference", d.siteRef)}${
        d.handover && !sample ? t("Information handover", humanDate(d.handover)) : ""
      }${d.dueDate && !sample ? t("Issue date", `${humanDate(d.dueDate)} — ${d.promisedDays || DIAGNOSTIC_WORKING_DAYS} working days from handover`) : ""}${t("Prepared by", doc.issuedBy)}</table>
      ${d.findings ? `<div class="blk"><h3>Findings in one paragraph</h3>${richText(d.findings)}</div>` : ""}
      ${DIAGNOSTIC_SECTIONS.map(([id, label], i) => section(i + 1, label, d[id])).join("")}
      ${d.appendix ? `<div class="blk"><h3>Appendix A · Document reconciliation ledger</h3><p class="rt-lede">Which of your own documents disagree with which. Set out as the documents state it.</p>${richText(d.appendix)}</div>` : ""}
      ${d.basis ? `<div class="blk"><h3>Basis of preparation</h3>${richText(d.basis)}</div>` : ""}
      <p class="legalnote">Every load, ratio, rate and duration in this report is a first-pass planning figure requiring validation by a competent person before use. Where information was not provided it is identified as missing rather than assumed. This report is decision support: it is not a design, a price or an instruction, and nothing safety-critical is resolved within it.</p>`;
  }

  if (doc.template === "requirements") {
    const sec = (n, title, body, lede) =>
      body ? `<div class="blk"><h3>${n} · ${title}</h3>${lede ? `<p class="rt-lede">${lede}</p>` : ""}${richText(body)}</div>` : "";
    return `
      <table class="meta">${t("Client", d.client)}${t("Project / scope", d.project)}${t("Package", d.package)}${t("Prepared by", doc.issuedBy)}</table>
      ${sec(1, "Purpose of this package", d.purpose)}
      ${sec(2, "Scope of works", d.scope)}
      ${sec(3, "Expressly excluded", d.excluded, "Every exclusion names the package or party that does hold the item. An exclusion that names nobody is a gap, and it will be found at the worst possible moment.")}
      ${sec(4, "Interfaces with other packages", d.interfaces, "What is handed over, in what state, and who certifies it. This section is why a package is bought rather than a scope left between two contracts.")}
      ${sec(5, "Performance requirements", d.performance)}
      ${sec(6, "Standards and statutory requirements", d.standards)}
      ${sec(7, "Programme requirements", d.programme)}
      ${sec(8, "Site information provided", d.siteinfo, "With its revision and status. What is not provided is stated, so a tenderer prices an assumption rather than a risk.")}
      ${sec(9, "Client-provided items and free issue", d.clientprov)}
      ${sec(10, "Quality, inspection and handover", d.quality)}
      ${sec(11, "Health, safety and environment", d.hse)}
      ${sec(12, "Commercial requirements", d.commercial)}
      <p class="legalnote">These Employer's Requirements state what is required, not how it is to be achieved, except where a method is
      itself a requirement. Where a tenderer's proposal departs from this document the departure must be stated in the tender return
      and priced separately, so that what is being compared is comparable.</p>`;
  }

  if (doc.template === "itt") {
    const sec = (n, title, body, lede) =>
      body ? `<div class="blk"><h3>${n} · ${title}</h3>${lede ? `<p class="rt-lede">${lede}</p>` : ""}${richText(body)}</div>` : "";
    return `
      <table class="meta">${t("Client", d.client)}${t("Project / scope", d.project)}${t("Package", d.package)}${
        d.returnBy ? t("Tenders to be returned by", humanDate(d.returnBy)) : ""
      }${d.clarifyBy ? t("Clarification deadline", humanDate(d.clarifyBy)) : ""}${t("Tender validity", d.validity)}</table>
      <div class="specimen-notice">
        <b>Read this document before pricing.</b> It sets out what must be returned, in what form, and exactly how tenders will be
        evaluated. The evaluation criteria and their weightings are published in section 3 — a tenderer who knows how they will be
        marked can put effort where it counts, and an award made against published weightings can be explained to those who did not win.
      </div>
      ${sec(1, "Contract to be entered into", d.contract)}
      ${sec(2, "What must be returned", d.returns, "Returns that cannot be compared cannot be scored. Use the schedules as issued.")}
      ${sec(3, "How tenders will be evaluated", d.evaluation, "Published before tenders are returned, and applied without change afterwards.")}
      ${sec(4, "Clarification procedure", d.clarifications, "Answers are issued to every tenderer. Anything else is not a competition.")}
      ${sec(5, "Conduct of this tender", d.conduct)}
      ${sec(6, "Specific to this tender", d.note)}
      <p class="legalnote">The client is not bound to accept the lowest or any tender, and reserves the right not to award. Tendering
      costs lie with the tenderer. Canvassing, or any agreement with another tenderer as to price or content, will disqualify.</p>`;
  }

  if (doc.template === "capability") {
    const person = (n, e, i) =>
      n
        ? `<div class="blk"><h3>Key person ${i} · ${esc(n)}</h3>
             <p class="rt-lede">The experience below is that of the named individual, held in previous employment. It is not a project record of ETABLIX or of JNN GLOBAL LTD.</p>
             ${richText(e)}</div>`
        : "";
    return `
      <table class="meta">${t("Submission to", d.client)}${t("Reference / lot", d.project)}${t("Prepared by", doc.issuedBy)}</table>
      <div class="specimen-notice">
        <b>Two separate things, kept separate.</b> Section 1 is the position of the company. Section 2 is the experience of named
        individuals, held in previous employment. ETABLIX makes no claim to have delivered, as a company, any project described in
        section 2 — and nothing in this document should be read as making one.
      </div>
      <div class="blk"><h3>1 · The company</h3>${richText(d.companyPosition)}</div>
      ${d.insurance ? `<div class="blk"><h3>1.1 · Insurance</h3>${richText(d.insurance)}</div>` : ""}
      ${d.accreditations ? `<div class="blk"><h3>1.2 · Accreditations and memberships</h3>${richText(d.accreditations)}</div>` : ""}
      <div class="blk"><h3>2 · Key personnel and their experience</h3>
        <p class="rt-lede">Assessed at selection stage as the experience of the people who will do the work. Each entry is verifiable with the individual and, where the buyer requires it, with the former employer.</p>
      </div>
      ${person(d.person1Name, d.person1Exp, 1)}
      ${person(d.person2Name, d.person2Exp, 2)}
      <div class="blk"><h3>3 · How ETABLIX would deliver this scope</h3>${richText(d.method)}</div>
      ${d.capacity ? `<div class="blk"><h3>4 · Capacity and resourcing</h3>${richText(d.capacity)}</div>` : ""}
      ${d.declare ? `<div class="blk"><h3>5 · Declared position</h3><p class="rt-lede">Stated here rather than left to be discovered.</p>${richText(d.declare)}</div>` : ""}
      <p class="legalnote">Every statement in this document is offered as accurate and is capable of verification. Where ETABLIX does not
      hold something — trading history, an accreditation, cover not yet incepted — it is declared in section 1 or section 5 rather than
      omitted. Individual experience is stated as individual experience throughout.</p>`;
  }

  if (doc.template === "inforequest") {
    const item = (n, title, detail, format) =>
      `<tr><td class="num">${n}</td><td><b>${title}</b><div class="rq">${detail}</div></td><td class="fmt">${format}</td></tr>`;
    return `
      <table class="meta">${t("Client", d.client)}${t("Project / site", d.project)}${t("For the attention of", d.contact)}${
        d.returnBy ? t("Requested by", humanDate(d.returnBy)) : ""
      }</table>
      <div class="blk"><p>The Site Systems Diagnostic is ${DIAGNOSTIC_WORKING_DAYS} working days from information handover. <b>The clock starts on the day the last item below arrives</b>, so a partial pack does not start it — and the report is only as good as what it is given. Send what exists as it exists; do not tidy it first. Where something does not exist, say so on the covering note rather than leaving it out: an absence we know about is a finding, and an absence we do not is a hole.</p></div>
      <div class="blk"><h3>What we need</h3>
        <table class="lines contents"><thead><tr><th></th><th>Item</th><th>Format</th></tr></thead><tbody>
        ${item(1, "Project programme", "Milestones, phases, shift patterns, and the access or possession date each one depends on. The current revision, not the tender one.", "PDF print of the Gantt <b>and</b> a task list as CSV")}
        ${item(2, "Workforce forecast", "The curve over the whole programme, the peak, its composition, and the percentage unable to commute daily.", "Excel exported to CSV, or PDF")}
        ${item(3, "Proposed site layout", "Every compound, with areas, access points, parking, welfare and laydown.", "PDF drawing at its stated scale, with the title block")}
        ${item(4, "Logistics plan", "Whatever exists, approved or draft — and which compounds it actually covers.", "PDF or Word")}
        ${item(5, "Temporary-services requirements", "Power, water, foul and comms as you have stated them, with the revision they were issued at.", "PDF or Word")}
        ${item(6, "Procurement package list", "Every package, its status, and who is buying it. Including the ones marked not started.", "Excel exported to CSV, or PDF")}
        ${item(7, "Mobilisation constraints", "Planning conditions in full, consents applied for and not, ecology, utilities, land and access agreements.", "PDF of the decision notices, not a summary")}
        ${item(8, "Site and utility information", "What surveys and investigations you hold — <b>and a list of what you do not</b>.", "PDF or Word")}
        </tbody></table>
      </div>
      <div class="blk"><h3>Two format rules that change the answer</h3>
        <p><b>Drawings as PDF, at scale, with the title block.</b> A drawing is read by looking at it — what adjoins what, what shares an access, what the hatching means. A screenshot, a cropped extract or a drawing without its title block loses the revision, the scale and the date, and we would be reading labels rather than a layout. DWG and DXF cannot be read here; export to PDF.</p>
        <p><b>Programmes as a PDF print plus a CSV task list.</b> Microsoft Project, Primavera P6 and Asta files cannot be opened here, and every one of those tools exports both. The PDF gives us the bars, the links and the float; the CSV gives us the dates to work backwards from. One without the other loses half of it.</p>
      </div>
      <div class="blk"><h3>What we do with it</h3>
        <p>Every document is read against every other one. Most of what a diagnostic is worth sits between two documents written weeks apart by different people who have not compared them — a shift pattern against a planning condition, a headcount against a welfare schedule, an enquiry against the drawing it was sized from. That is why we ask for the current revision of everything and for the documents you think are superseded: the gap between them is usually the finding.</p>
        <p>Every figure we produce is a first-pass planning figure for validation by a competent person. Nothing safety-critical is resolved in the report; it is flagged.</p>
      </div>
      ${d.note ? `<div class="blk"><h3>For this engagement</h3>${richText(d.note)}</div>` : ""}
      <p class="legalnote">Information supplied for this engagement is treated as confidential and used only to produce your report. Send it however suits you — if a secure transfer is preferred, say so and we will arrange one.</p>`;
  }

  // Every pipeline deliverable renders the same way, from its own template's
  // section list — so a fifth one needs a spec and not a renderer.
  const pipelineTpl = TEMPLATES.find((x) => x.id === doc.template && x.pipeline);
  if (pipelineTpl) {
    const rel = (d.dueDate && !sample) ? releaseStatus(d.dueDate) : null;
    const hold =
      rel?.state === "held" && !doc.earlyRelease
        ? `<div class="holdnote"><b>Do not issue before ${esc(humanDate(d.dueDate))}.</b> This engagement was sold as ${d.promisedDays || DIAGNOSTIC_WORKING_DAYS} working days from information handover on ${esc(humanDate(d.handover))}. ${rel.days} working day${rel.days === 1 ? "" : "s"} remain. Internal review copy.</div>`
        : "";

    // ONE PART, ISSUED ON ITS OWN.
    //
    // A tender pack is not a report with chapters. The tenderer's estimator
    // opens the pricing schedule, their bid manager opens the instructions,
    // and their commercial lead opens the form of tender — three people, three
    // documents, and handing all three one 90-page PDF makes every one of them
    // slower. So each part renders as its own document, under the pack's
    // number with the part on it, and says which pack it belongs to.
    if (part && pipelineTpl.parts) {
      const idx = part - 1;
      const [sid, label] = pipelineTpl.sections[idx];
      const body = d[sid];
      return `
        ${hold}
        <table class="meta">${t("Client", d.client)}${t("Project / site", d.project)}${t(
          "Part",
          `${part} of ${pipelineTpl.sections.length} — ${label}`
        )}${t("Issued with", `${doc.number}, ${pipelineTpl.documentTitle}`)}${t("Prepared by", doc.issuedBy)}</table>
        ${body ? richText(body) : '<p><b>This part is empty.</b> It was not produced by the run this pack was drafted from, and an empty part must not be issued — a tenderer reads an omission as a decision.</p>'}
        ${part === pipelineTpl.sections.length && d.packStatement ? `<div class="blk"><h3>${checkHeading(doc)}</h3><p class="rt-lede">Performed by the system on the run this was drafted from, not by eye.</p>${richText(d.packStatement)}</div>` : ""}
        <div class="blk"><h3>Where this part sits</h3><table class="lines contents"><thead><tr><th>Part</th><th>Document</th><th>Status</th></tr></thead><tbody>${pipelineTpl.sections
          .map(([oid, olabel], i) => `<tr><td class="num">${i + 1}</td><td>${esc(olabel)}</td><td class="st">${i === idx ? "This document" : d[oid] ? "Issued with this pack" : "NOT ISSUED"}</td></tr>`)
          .join("")}</tbody></table></div>
        <p class="legalnote">${esc(pipelineTpl.legal)}</p>`;
    }

    return `
      ${hold}
      <table class="meta">${t("Client", d.client)}${t("Project / site", d.project)}${
        d.handover && !sample ? t("Information handover", humanDate(d.handover)) : ""
      }${d.dueDate && !sample ? t("Issue date", `${humanDate(d.dueDate)} — ${d.promisedDays || DIAGNOSTIC_WORKING_DAYS} working days from handover`) : ""}${t("Prepared by", doc.issuedBy)}</table>
      ${d.findings ? `<div class="blk"><h3>${esc(pipelineTpl.summaryLabel)}</h3>${richText(d.findings)}</div>` : ""}
      ${pipelineTpl.sections.map(([sid, label], i) => section(i + 1, label, d[sid])).join("")}
      ${d.packStatement ? `<div class="blk"><h3>${checkHeading(doc)}</h3><p class="rt-lede">Performed by the system on the run this was drafted from, not by eye.</p>${richText(d.packStatement)}</div>` : ""}
      ${d.appendix ? `<div class="blk"><h3>${esc(pipelineTpl.appendixLabel.replace(/^Appendix A — /, "Appendix A · "))}</h3>${richText(d.appendix)}</div>` : ""}
      ${d.basis ? `<div class="blk"><h3>Basis of preparation</h3>${richText(d.basis)}</div>` : ""}
      <p class="legalnote">${esc(pipelineTpl.legal)}</p>`;
  }

  if (doc.template === "sitereq") {
    const rel = (d.dueDate && !sample) ? releaseStatus(d.dueDate) : null;
    const hold =
      rel?.state === "held" && !doc.earlyRelease
        ? `<div class="holdnote"><b>Do not issue before ${esc(humanDate(d.dueDate))}.</b> This engagement was sold as ${d.promisedDays || DIAGNOSTIC_WORKING_DAYS} working days from information handover on ${esc(humanDate(d.handover))}. ${rel.days} working day${rel.days === 1 ? "" : "s"} remain. Internal review copy.</div>`
        : "";
    return `
      ${hold}
      <table class="meta">${t("Client", d.client)}${t("Project / site", d.project)}${
        d.handover && !sample ? t("Information handover", humanDate(d.handover)) : ""
      }${d.dueDate && !sample ? t("Issue date", `${humanDate(d.dueDate)} — ${d.promisedDays || DIAGNOSTIC_WORKING_DAYS} working days from handover`) : ""}${t("Prepared by", doc.issuedBy)}</table>
      ${d.findings ? `<div class="blk"><h3>Requirements summary in one paragraph</h3>${richText(d.findings)}</div>` : ""}
      ${SITEREQ_SECTIONS.map(([id, label], i) => section(i + 1, label, d[id])).join("")}
      ${d.appendix ? `<div class="blk"><h3>Appendix A · Requirement traceability and open items</h3><p class="rt-lede">Every requirement traced to the document, duty or condition that mandates it — and everything that must close before this package is issued.</p>${richText(d.appendix)}</div>` : ""}
      ${d.basis ? `<div class="blk"><h3>Basis of preparation</h3>${richText(d.basis)}</div>` : ""}
      <p class="legalnote">This package is decision support and a drafting service. It is not a design, not a price and not legal advice, and nothing within it appoints ETABLIX as Principal Contractor under CDM 2015 — that is a defined legal role and holding it must be an explicit, priced and insured decision. Requirements marked [PROPOSED] require the client's approval before issue. Every load, ratio, rate and duration is a first-pass planning figure requiring validation by a competent person.</p>`;
  }

  if (doc.template === "specimen") {
    const shown = new Set(SPECIMEN_SECTIONS);
    const contents = DIAGNOSTIC_SECTIONS.map(
      ([id, label], i) =>
        `<tr><td class="num">${i + 1}</td><td>${esc(label)}</td><td class="st">${shown.has(id) ? "Shown in full" : "In the full report"}</td></tr>`
    ).join("");
    return `
      <table class="meta">${t("Illustrative project", d.project)}${t("Document type", "Specimen extract")}</table>
      <div class="specimen-notice">
        <b>Illustrative worked example.</b> This extract demonstrates the format, depth and method of a Site Systems Diagnostic.
        It is <b>not a project ETABLIX has delivered</b>, and the client, site, figures and findings within it are invented for
        illustration. No part of it describes real work, a real client or a real contract.
      </div>
      <div class="blk"><h3>Findings in one paragraph</h3>${richText(d.findings)}</div>
      <div class="blk"><h3>3 · Supplier-interface matrix <span class="tag">shown in full</span></h3>${richText(d.s3)}</div>
      <div class="blk"><h3>7 · Mobilisation constraints <span class="tag">shown in full</span></h3>${richText(d.s7)}</div>
      <div class="blk"><h3>What the full report contains</h3>
        <table class="lines contents"><tbody>${contents}</tbody></table>
        <p class="legalnote" style="margin-top:10px;">Twelve deliverables, typically 25–40 pages, issued within ten working days of information handover and presented to your leadership. Fixed fee, defined deliverable, yours to keep whatever you decide afterwards.</p>
      </div>
      ${d.note ? `<div class="blk"><h3>A note on the figures</h3>${richText(d.note)}</div>` : ""}`;
  }

  if (doc.template === "report") {
    return `
      <table class="meta">${t("Client", d.client)}${t("Project / site", d.project)}${t("Week ending", d.weekEnding)}</table>
      ${para("Progress this week", d.progress)}
      ${para("Service status", d.services)}
      ${para("Interfaces & constraints", d.interfaces)}
      ${para("Risks & lookahead", d.risks)}
      ${para("Decisions needed", d.decisions)}`;
  }
  return "<p>Unknown template.</p>";
}

/**
 * The rendered document, as one self-contained HTML page.
 *
 * Exported because the client portal renders the same invoice the desk
 * renders. Two renderers would be two documents with one number on them,
 * which is the sort of thing that is discovered in a dispute.
 */
export function renderDocument(doc, part = null, opts = {}) {
  const { sample = false, mark = null } = opts;
  let { synthetic = false, tile = false } = opts;
  /* A tiled mark only makes sense with a mark to tile, and the allowlist
     decides which marks tile by default. An explicit tile:false can turn it
     off — the desk's own view of an unpaid proof does not need to fight the
     watermark to read the thing it wrote. */
  const tileDefault = (markFor(mark) || {}).tile === true;
  tile = opts.tile === undefined ? tileDefault : !!opts.tile;
  /* `synthetic` only means anything on a sample, and it changes who the
     notice is written for.
       sample           → a caution to the SENDER: this is not anonymised.
       sample+synthetic → a statement to the READER: none of this is real.
     The first belongs on a copy of a live engagement. The second is what goes
     to a prospect, and the difference matters: a document you have just
     emailed somebody that tells them "do not send this outside this company"
     reads as a mistake, and a procurement manager notices it.

     Clamped to sample here as well as refused at the route, so the function
     cannot be asked for a state that has no meaning: on the controlled copy,
     `synthetic` changes nothing at all, down to the picker highlight. */
  synthetic = synthetic && sample;
  /* An explicit ?mark wins. Otherwise a sample is stamped SAMPLE and the
     specimen template is stamped SPECIMEN, so the defaults are the same as
     before this option existed. */
  const wm = markFor(mark)
    || (sample ? markFor("SAMPLE") : doc.template === "specimen" ? markFor("SPECIMEN") : null);
  const tpl = TEMPLATES.find((x) => x.id === doc.template);
  const partLabel = part && tpl?.parts ? ` / ${tpl.partNoun} ${part}` : "";
  const partTitle = part && tpl?.parts ? tpl.sections[part - 1]?.[1] : null;
  /* A sample is sent to prospects for months. A creation date on it tells a
     reader in February only how long ago anything was last produced here. */
  const dateStr = sample
    ? ""
    : new Date(doc.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><title>${esc(doc.number)}${esc(partLabel)} — ${esc(partTitle || doc.templateName)}</title>
<style>
  body { font-family: Georgia, "Times New Roman", serif; color: #1d232a; margin: 0; background: #fff; }
  .page { max-width: 820px; margin: 0 auto; padding: 48px 52px 60px; }
  .head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #14181d; padding-bottom: 18px; }
  .wordmark { font-family: Arial Black, Arial, sans-serif; font-size: 30px; letter-spacing: -1px; }
  .wordmark small { display: block; font-family: Arial, sans-serif; font-size: 9px; font-weight: bold; letter-spacing: 3px; color: #9c7a3c; margin-top: 3px; }
  .docid { text-align: right; font-family: Arial, sans-serif; }
  .docid b { display: block; font-size: 17px; }
  .docid span { font-size: 12px; color: #5b6672; }
  h2.doctitle { font-family: Arial, sans-serif; font-size: 21px; margin: 26px 0 18px; }
  table.meta { border-collapse: collapse; margin: 0 0 20px; font-size: 13.5px; }
  table.meta th { text-align: left; padding: 4px 18px 4px 0; color: #5b6672; font-weight: normal; font-family: Arial, sans-serif; font-size: 12px; white-space: nowrap; vertical-align: top; }
  table.meta td { padding: 4px 0; }
  table.lines { border-collapse: collapse; width: 100%; font-size: 13.5px; margin: 8px 0 4px; }
  table.lines th { font-family: Arial, sans-serif; font-size: 11px; letter-spacing: 1px; text-transform: uppercase; text-align: left; border-bottom: 2px solid #14181d; padding: 8px 10px 6px 0; }
  table.lines td { border-bottom: 1px solid #dcd7cc; padding: 8px 10px 8px 0; vertical-align: top; }
  table.lines tfoot td { border-bottom: none; padding: 6px 10px 2px 0; }
  tr.grand td { border-top: 2px solid #14181d; padding-top: 10px; font-size: 15px; }
  .tr { text-align: right; }
  .blk { margin: 22px 0 0; }
  /* Agent-authored section content. */
  ul.rt, ol.rt { margin: 8px 0 0; padding-left: 20px; font-size: 13.5px; line-height: 1.65; }
  p.rt-lede { font-size: 13px; color: #5b6672; margin: 0 0 8px; }
  h4.rt-h { font-family: Arial, sans-serif; font-size: 12.5px; letter-spacing: 0.4px; margin: 16px 0 2px; color: #14181d; }
  h4.rt-h1 { font-family: Arial, sans-serif; font-size: 15px; letter-spacing: 0.2px; margin: 26px 0 8px; padding-bottom: 5px; border-bottom: 1px solid #dcd7cc; color: #14181d; }
  h4.rt-h1:first-child { margin-top: 4px; }
  ul.rt li, ol.rt li { margin-bottom: 5px; }
  .blk table.lines { font-size: 12.5px; }
  .blk table.lines td, .blk table.lines th { padding-right: 12px; }
  .blk .rq { color: #5b6672; font-size: 12.5px; line-height: 1.5; margin-top: 3px; max-width: 62ch; }
  table.lines td.fmt { font-family: Arial, sans-serif; font-size: 11.5px; color: #14181d; white-space: normal; width: 210px; vertical-align: top; }
  table.contents td.num { width: 26px; color: #9c7a3c; font-family: Arial, sans-serif; font-weight: bold; }
  table.contents td.st { text-align: right; font-family: Arial, sans-serif; font-size: 11px; color: #5b6672; white-space: nowrap; }
  .tag { font-family: Arial, sans-serif; font-size: 10px; letter-spacing: 1.4px; text-transform: uppercase; color: #9c7a3c; border: 1px solid #9c7a3c; border-radius: 100px; padding: 2px 8px; vertical-align: middle; margin-left: 6px; }
  .holdnote { border: 2px solid #c0392b; background: #fdf6f5; color: #8e2b21; padding: 12px 16px; margin: 0 0 18px; font-size: 13px; line-height: 1.55; font-family: Arial, sans-serif; }
  .specimen-notice { border-left: 4px solid #c0392b; background: #fdf6f5; padding: 14px 18px; margin: 4px 0 22px; font-size: 13.5px; line-height: 1.6; }
  /* SPECIMEN watermark — fixed, so it repeats on every printed page and
     survives a screenshot or a single forwarded sheet. */
  .wm { position: fixed; inset: 0; z-index: 0; pointer-events: none; overflow: hidden; }
  .wm span { position: absolute; top: 42%; left: 50%; transform: translate(-50%, -50%) rotate(-32deg);
    font-family: Arial Black, Arial, sans-serif; font-size: 118px; letter-spacing: 14px;
    color: rgba(156, 122, 60, 0.11); white-space: nowrap; }
  /* A long mark has to shrink or it runs off the page and reads as a smudge. */
  .wm.len2 span { font-size: 82px; letter-spacing: 8px; }
  .wm.len3 span { font-size: 58px; letter-spacing: 5px; }
  .wm.red span { color: rgba(192, 57, 43, 0.10); }

  /* TILED — for the unpaid proof copy. Real elements rather than a repeating
     background image, because a browser printing with backgrounds switched
     off drops a background and prints text regardless. Every mark is a span. */
  .wm.tile { display: grid; grid-template-columns: repeat(4, 1fr);
             align-content: space-evenly; padding: 14mm 6mm; }
  .wm.tile span { position: static; top: auto; left: auto;
                  transform: rotate(-28deg); text-align: center;
                  font-size: 19px; letter-spacing: 1.5px; line-height: 2.9;
                  color: rgba(192, 57, 43, 0.30); white-space: nowrap; }
  .page { position: relative; z-index: 1; }
  /* Screen renders lighter than print does, so print gets a touch more. */
  @media print {
    .wm span { color: rgba(156, 122, 60, 0.15); }
    .wm.red span { color: rgba(192, 57, 43, 0.13); }
    /* The proof copy prints as heavily as it displays. Printing it is the
       exact moment the mark has to be there. */
    .wm.tile span { color: rgba(192, 57, 43, 0.32); }
  }
  .blk h3 { font-family: Arial, sans-serif; font-size: 12px; letter-spacing: 1.5px; text-transform: uppercase; color: #9c7a3c; margin: 0 0 6px; }
  .blk p { margin: 0; font-size: 13.5px; line-height: 1.6; }
  .legalnote { font-size: 12px; color: #5b6672; line-height: 1.55; border-left: 3px solid #9c7a3c; padding-left: 12px; margin: 18px 0 0; }
  .foot { margin-top: 46px; border-top: 1px solid #dcd7cc; padding-top: 14px; font-family: Arial, sans-serif; font-size: 10.5px; color: #5b6672; line-height: 1.6; }
  .toolbar { position: fixed; top: 14px; right: 16px; }
  .toolbar { display: flex; gap: 8px; align-items: flex-start; }
  .markpick { font-family: Arial, sans-serif; font-size: 13px; position: relative; }
  .markpick summary { padding: 9px 18px; background: #fff; color: #14181d; border: 1px solid #9c7a3c;
    border-radius: 4px; cursor: pointer; list-style: none; white-space: nowrap; }
  .markpick summary::-webkit-details-marker { display: none; }
  .markpick > div { position: absolute; right: 0; top: 40px; width: 268px; background: #fff;
    border: 1px solid #dcd7cc; border-radius: 5px; box-shadow: 0 8px 26px rgba(20,24,29,0.16); padding: 6px; }
  .markpick a { display: block; padding: 7px 10px; border-radius: 4px; text-decoration: none;
    color: #14181d; font-weight: bold; font-size: 12.5px; letter-spacing: 0.3px; }
  .markpick a small { display: block; font-weight: normal; letter-spacing: 0; color: #5b6672; font-size: 11.5px; }
  .markpick a:hover { background: #f4f1ea; }
  .markpick a.red { color: #a8332a; }
  .markpick a.off { color: #5b6672; }
  .markpick a[aria-current] { background: #f0ece2; box-shadow: inset 2px 0 0 #9c7a3c; }
  .markpick hr { border: 0; border-top: 1px solid #ece7dc; margin: 5px 2px; }
  @media print { .markpick { display: none; } }
  .toolbar button { font-family: Arial, sans-serif; font-size: 13px; padding: 9px 20px; background: #14181d; color: #fff; border: 0; border-radius: 4px; cursor: pointer; }
  @media print { .toolbar { display: none; } .page { padding: 0; } }
</style></head><body>${wm ? `<div class="wm ${wm.tone === "red" ? "red " : ""}${tile ? "tile" : `len${Math.min(3, wm.word.split(" ").length)}`}">${
  tile ? Array.from({ length: 44 }, () => `<span>${esc(wm.word)}</span>`).join("") : `<span>${esc(wm.word)}</span>`
}</div>` : ""}
<div class="toolbar">
  <details class="markpick"><summary>Watermark</summary><div>
    ${MARKS.map((m) => `<a href="?${new URLSearchParams({ ...(part ? { part: String(part) } : {}), ...(sample ? { sample: "1" } : {}), mark: m.word }).toString()}" class="${m.tone}"${wm && wm.word === m.word ? " aria-current=\"true\"" : ""}>${esc(m.word)}<small>${esc(m.note)}</small></a>`).join("")}
    <a href="?${new URLSearchParams({ ...(part ? { part: String(part) } : {}), ...(sample ? { sample: "1" } : {}) }).toString()}" class="off">No watermark<small>The document as issued.</small></a>
    <hr>
    <a href="?${new URLSearchParams({ ...(part ? { part: String(part) } : {}), ...(sample ? {} : { sample: "1" }) }).toString()}" class="gold">${sample ? "Back to the issued copy" : "Sample copy"}<small>${sample ? "Restores the hold banner and the dates." : "Drops the hold banner, the delivery dates and the issue date."}</small></a>
    <a href="?${new URLSearchParams({ ...(part ? { part: String(part) } : {}), sample: "1", synthetic: "1" }).toString()}" class="gold"${synthetic ? " aria-current=\"true\"" : ""}>Sample — synthetic project<small>For sending out: says on its face that the project is invented.</small></a>
  </div></details>
  <button onclick="print()">Print / save as PDF</button>
</div>
<div class="page">
  <div class="head">
    <div class="wordmark">ETABLIX<small>INTEGRATED SITE SERVICES · A GROUPE NSEYA BRAND</small></div>
    <div class="docid"><b>${esc(doc.number)}${esc(partLabel)}</b><span>${esc(doc.templateName)}${dateStr ? "<br>" + dateStr : ""}<br>${sample ? "Sample copy" : "Issued by " + esc(doc.issuedBy)}</span></div>
  </div>
  <h2 class="doctitle">${esc(partTitle || headingFor(doc))}${partTitle ? "" : headingSuffix(doc)}</h2>
  ${sample ? (synthetic ? `<div class="specimen-notice"><b>SAMPLE — a worked example on a synthetic project.</b>
    ${esc(doc.data?.project || "The project")}${doc.data?.client ? ` and ${esc(doc.data.client)}` : ""} do not exist. No figure, name or
    date in this report describes anything real. It is provided to show the form and depth of the
    deliverable, not to evidence delivered work, and it is not the controlled copy of ${esc(doc.number)}.
    A real client's report is never shown to a third party, anonymised or otherwise.</div>`
  : `<div class="specimen-notice"><b>SAMPLE COPY — not an issued document.</b> It is provided to show the
    form and depth of the deliverable. It carries no issue date, is not the controlled copy of
    ${esc(doc.number)}, and must not be relied on. <b>It is not anonymised:</b> whatever client, project and figures
    were entered are still in it, so do not send it outside this company unless every party named has agreed
    to that, or unless the content is synthetic — in which case take the link marked "synthetic" so the
    document says so on its face.</div>`) : ""}
  ${renderBody(doc, part, { sample })}
  <div class="foot">
    ETABLIX and Nseya Group Construction are trading names of JNN GLOBAL LTD · Registered in England &amp; Wales · Company No. 15405437<br>
    Registered office: Groupe Nseya House, Kingstanding, Birmingham B44 8DJ, United Kingdom<br>
    contact@etablix.com · +44 7493 216101 · etablix.com
  </div>
</div></body></html>`;
}

/**
 * The parts of a pack, each with the link that renders it on its own.
 *
 * Without this the desk has one link to a bound pack and has to know that
 * ?part=4 exists to get the pricing schedule out of it — which means the
 * separate files are a feature only the person who built it can use.
 */
router.get("/:id/parts", requireAuth, deliveryFinance, (req, res) => {
  const doc = collection("documents").find((x) => x.id === req.params.id);
  if (!doc) return res.status(404).json({ error: "Document not found." });
  const tpl = TEMPLATES.find((x) => x.id === doc.template);
  if (!tpl?.parts) return res.status(400).json({ error: "This document is not issued in parts." });
  res.json({
    number: doc.number,
    documentTitle: tpl.documentTitle,
    parts: tpl.sections.map(([sid, label], i) => ({
      part: i + 1,
      id: sid,
      label,
      empty: !String(doc.data?.[sid] || "").trim(),
      path: `/api/docs/${doc.id}/render?part=${i + 1}`,
    })),
  });
});

router.get("/:id/render", tokenAuth, (req, res) => {
  const doc = collection("documents").find((x) => x.id === req.params.id);
  if (!doc) return res.status(404).send("Document not found.");
  // ?part=4 renders one part of a pack as its own issuable document. Out of
  // range is refused rather than clamped: a link to part 9 of an eight-part
  // pack is a wrong link, and silently serving part 8 hides that.
  const tpl = TEMPLATES.find((x) => x.id === doc.template);
  const raw = String(req.query.part || "").trim();
  // ?sample=1 renders the same document as a SAMPLE: watermarked on every
  // page, without the hold banner, without the delivery dates and without an
  // issue date. It is for showing a prospect the shape of the deliverable.
  //
  // It is a RENDER option and not a document state, on purpose. The stored
  // document, its number and its hold status are untouched, so a sample can
  // never be mistaken for the controlled copy or be used to get round the
  // release date — the desk's own copy still carries the banner.
  //
  // It does NOT anonymise anything. Whatever client and figures were entered
  // are still in it, and the notice on the page says so.
  const sample = /^(1|true|yes)$/i.test(String(req.query.sample || "").trim());

  // ?mark=DRAFT stamps a word on every page WITHOUT changing the document.
  // Refused rather than ignored when it is not a mark we have: a link that
  // silently produced an unmarked page would be read as a marked one.
  const markRaw = String(req.query.mark || "").trim();
  if (markRaw && !markFor(markRaw)) {
    return res.status(400).send(`Not a watermark. Available: ${MARKS.map((m) => m.word).join(", ")}.`);
  }
  const mark = markRaw || null;

  // ?synthetic=1 says the CONTENT is invented, so the notice addresses the
  // reader rather than cautioning the sender. Only meaningful with sample.
  const synthetic = /^(1|true|yes)$/i.test(String(req.query.synthetic || "").trim());
  if (synthetic && !sample) {
    return res.status(400).send("synthetic=1 only applies to a sample copy. Add sample=1.");
  }

  if (!raw) return res.send(renderDocument(doc, null, { sample, mark, synthetic }));
  if (!tpl?.parts) return res.status(400).send("This document is not issued in parts.");
  const part = Number(raw);
  if (!Number.isInteger(part) || part < 1 || part > tpl.sections.length) {
    return res.status(404).send(`This pack has parts 1 to ${tpl.sections.length}.`);
  }
  res.send(renderDocument(doc, part, { sample, mark, synthetic }));
});

/**
 * Mint a document from inside another route — the client portal raises
 * deposit and balance invoices automatically, and they must be the same
 * numbered documents, in the same series, as the ones raised by hand.
 * An automatic invoice that lives somewhere else is a second ledger.
 */
export function createDocument({ template, data, issuedBy = "ETABLIX", title, party }) {
  const tpl = TEMPLATES.find((t) => t.id === template);
  if (!tpl) throw new Error("Unknown document template: " + template);
  const clean = { ...data, lines: cleanLines(data.lines || []) };
  return insert("documents", {
    template: tpl.id,
    templateName: tpl.name,
    number: nextNumber(tpl.prefix),
    title: title || clean.project || clean.client || tpl.name,
    party: party || clean.client || "\u2014",
    total: clean.lines.reduce((s, l) => s + l.qty * l.rate, 0),
    issuedBy,
    data: clean,
  });
}

export default router;
