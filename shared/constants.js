/**
 * ETABLIX shared constants — used by both the backend (Node) and the
 * frontend (browser ESM). Keep this file dependency-free.
 */

export const COMPANY = {
  name: "ETABLIX",
  // "PART OF NSEYA GROUP CONSTRUCTION", one word order, one spelling.
  // Director's decision, 31 December 2026, replacing "a Groupe Nseya brand".
  //
  // NSEYA GROUP CONSTRUCTION IS A TRADING NAME, NOT A PARENT. There is one
  // legal entity — JNN GLOBAL LTD, company 15405437 — with no group, no
  // holding company and no subsidiary. ETABLIX, NSEYA Group Construction and
  // JNseya Construction Consultant are three trading names of that one
  // company, so "part of" here is brand architecture and not a corporate
  // claim. It is safe only because the footer beside it resolves both names
  // to JNN GLOBAL LTD and its number; "a Nseya Group Construction COMPANY"
  // is still forbidden, in any word order, because that word sends a reader
  // to Companies House for an entity that does not exist.
  //
  // THE REGISTERED OFFICE DOES NOT MOVE WITH THE BRAND. Companies House
  // records it at Groupe Nseya House, and an address is not a strapline. The
  // 110 occurrences of that building name across this repository stayed where
  // they were when the other 194 changed.
  //
  // THIS WAS THE THIRD SURFACE THE OLD ENDORSEMENT FORM SURVIVED ON. It came
  // off 45 published pages on 25 November and off every outbound email
  // template on 27 November, and sat here until 1 December — in the one file
  // that is BOTH served to the browser at /shared AND imported by ai.js,
  // comms.js, signals/parse.js and routes/docs.js. Nothing rendered it, which
  // is the only reason it was not live: the next person wanting the strapline
  // reaches for COMPANY.group and ships it into an agent brief or an email
  // signature. That is why this value changed in the same commit as the pages.
  group: "part of Nseya Group Construction",
  strapline: "Integrated Site Services",
  tagline: "One site. One accountable operating system.",
  email: "contact@etablix.com",
  phone: "+44 7493 216101",
  address: "Groupe Nseya House, Kingstanding, Birmingham, B44 8DJ",
  location: "Birmingham, United Kingdom",
  territories: "Serving UK, Ireland, Europe and selected international programmes",
};

/**
 * WHAT THIS COMPANY HOLDS, IN ONE PLACE, WITH A STATUS.
 *
 * ON 27 NOVEMBER 2026 A VERBAL REPORT THAT CONSTRUCTIONLINE GOLD WAS HELD WAS
 * WRITTEN INTO SIX PLACES, and on 11 December it turned out the assessment was
 * not finished. For a fortnight the public page said "The company HOLDS
 * Constructionline Gold" on a card headed "Accreditations — stated honestly",
 * and COMPANY_BRIEF told all thirty-eight agents — draftPrequal among them —
 * that it was claimable. A prequalification answer is a declaration.
 *
 * The error was not the report. It was that one sentence spoken aloud became
 * six independent edits, so correcting it meant finding all six, and nothing
 * would have failed if one had been missed.
 *
 * SO THERE IS ONE RECORD AND IT CARRIES A STATUS. "in_assessment" is not a
 * weaker form of "held": while it stands, nothing anywhere may claim the
 * accreditation, and accreditations.test.mjs fails the build if any page,
 * brief or outbound document does. When the certificate is issued this moves
 * to "held" with its date, in one edit, and everything downstream follows.
 *
 * THAT EDIT WAS MADE ON 28 DECEMBER 2026. Both certificates were issued on
 * 14 December 2026, reported by the director on 28 December. The fortnight in
 * between is the mirror of the first error and the more expensive direction
 * of it: a stale denial does not embarrass anybody, it simply loses the gate
 * before the bid is read, and draftPrequal was answering "not held" on forms
 * for fourteen days. Both failures came from the same cause — a status that
 * lived in prose instead of in a record — and this is the record working.
 *
 * A certificate NUMBER is still never written into this file, a page or a
 * brief. It is a declaration, it belongs with the business, and nothing here
 * needs it in order to be true.
 */
export const ACCREDITATIONS = [
  {
    id: "constructionline-gold",
    name: "Constructionline Gold",
    carries: "the Common Assessment Standard, developed with Build UK",
    status: "held",
    since: "2026-12-14",
    expected: null,
    // THE ASSESSMENT LEVEL IS NOT RECORDED AND IS NOT CLAIMED. The Common
    // Assessment Standard has a desktop and a site-based level, and which one
    // this membership carries is a fact to read off the certificate rather
    // than infer from the word "Gold". Nothing may state one until it has
    // been read off and recorded here.
    note: "Issued 14 December 2026, reported 28 December. Certificate reference not yet recorded; nothing may quote one until it is.",
  },
  {
    id: "ssip",
    name: "SSIP certificate from Once For All Health & Safety",
    carries: "the health and safety pass/fail on most utility and local authority gates",
    status: "held",
    since: "2026-12-14",
    expected: null,
    note: "Included within the Constructionline Gold assessment above; issued with it on 14 December 2026. Certificate reference not yet recorded.",
  },
  {
    id: "pi-pl",
    name: "Professional indemnity and public liability, £5,000,000 each",
    carries: "cover for a consultant — building, and procurement",
    status: "held",
    since: "2026-10-26",
    expected: null,
    note: "In force. Does not respond to holding works contracts.",
  },
];

/** May this accreditation be named as held, anywhere, by anything? */
export const mayClaim = (id) =>
  ACCREDITATIONS.some((a) => a.id === id && a.status === "held");

/** Those genuinely held, for a brief or a page to list. */
export const heldAccreditations = () => ACCREDITATIONS.filter((a) => a.status === "held");

/** Those still being assessed, which may be described ONLY as in progress. */
export const pendingAccreditations = () => ACCREDITATIONS.filter((a) => a.status === "in_assessment");

export const ROLES = {
  ADMIN: "admin",
  COMMERCIAL_MANAGER: "commercial_manager",
  OPERATIONS_DIRECTOR: "operations_director",
  PROJECT_MANAGER: "project_manager",
  SITE_ENGINEER: "site_engineer",
  QA_INSPECTOR: "qa_inspector",
};

/**
 * Access levels for the internal Commercial OS.
 *   COMMERCIAL — pricing studio, bid/no-bid screen, GTM accounts,
 *                prime-bid gates and the company set-up checklist.
 *   DELIVERY_FINANCE — cash-flow desk, valuations, EVM gate, retention
 *                      ledger and the enterprise risk register.
 * Admin always has both; roles listed here are in addition to admin.
 */
export const ACCESS = {
  COMMERCIAL: [ROLES.ADMIN, ROLES.COMMERCIAL_MANAGER, ROLES.OPERATIONS_DIRECTOR],
  DELIVERY_FINANCE: [
    ROLES.ADMIN,
    ROLES.COMMERCIAL_MANAGER,
    ROLES.OPERATIONS_DIRECTOR,
    ROLES.PROJECT_MANAGER,
  ],
};

export const SECTORS = [
  "Grid / power",
  "Renewable energy",
  "Data centre",
  "Rail / major civils",
  "Industrial / mining",
  "Developer / EPC",
];

/** Services a client can request in the business enquiry form. */
export const SERVICES = [
  "Site Systems Diagnostic",
  "Site infrastructure strategy",
  "Managed Procurement Desk",
  "Workforce village delivery",
  "Management Integrator",
  "Prime Service Contractor",
  "CONSTRUX demonstration",
  "VERYX demonstration",
];

/**
 * THE THREE DELIVERY MODELS, AS DATA RATHER THAN AS PROSE.
 *
 * SERVICES above lists their names. Who actually does what under each has
 * lived only in documents, which means an agent writing a requirements
 * package has had no way to know whether the client or ETABLIX will hold the
 * supplier contracts — and "ETABLIX contracts the suppliers" written under an
 * Advisory appointment is not a style error, it is a material misstatement of
 * the commercial arrangement in a document a client issues to the market.
 *
 * Three rows carry the whole commercial argument and are meant to be read
 * together: who holds the contracts, who pays the suppliers, and who makes the
 * release decision.
 */
export const DELIVERY_MODELS = [
  {
    id: "advisory",
    code: "A",
    name: "Advisory",
    holdsSupplierContracts: "client",
    paysSuppliers: "client",
    runsEnquiryAndEvaluation: "client",
    directsMobilisation: "client",
    managesPackageInterfaces: "client",
    offerable: true,
    summary:
      "We write the output specification, package boundaries and tender documents. " +
      "You contract every supplier, run the enquiry and direct delivery.",
  },
  {
    id: "integrator",
    code: "B",
    name: "Management Integrator",
    holdsSupplierContracts: "client",
    paysSuppliers: "client",
    runsEnquiryAndEvaluation: "etablix",
    directsMobilisation: "etablix",
    managesPackageInterfaces: "etablix",
    offerable: true,
    summary:
      "You still hold every supplier contract and pay every supplier. We run the " +
      "enquiry, the evaluation, mobilisation and the interfaces between packages, " +
      "and we never hold your supply-chain money.",
  },
  {
    id: "prime",
    code: "C",
    name: "Prime Service Contractor",
    holdsSupplierContracts: "etablix",
    paysSuppliers: "etablix",
    runsEnquiryAndEvaluation: "etablix",
    directsMobilisation: "etablix",
    managesPackageInterfaces: "etablix",
    /**
     * OPEN FOR APPOINTMENT. Director's instruction, 22 December 2026: ETABLIX
     * begins delivering under Model C from 4 January 2027.
     *
     * THIS FLAG WAS false AND THE REASON IS KEPT RATHER THAN DELETED, because
     * it is the reason and not an old opinion. The professional indemnity and
     * public liability policy recorded against this business insures a
     * CONSULTANT — "Consultant — building", "Consultant — procurement" — and a
     * consultant's policy does not respond to holding works contracts. Under
     * Model C the company holds every supplier contract and pays every
     * supplier, which is contracting and not advising.
     *
     * So the flag opening is a COMMERCIAL DECISION resting on an insurance
     * precondition that code cannot verify and this file does not pretend to.
     * It is recorded in `condition` below with the person it belongs to. If
     * cover that answers works contracts is not in force when a Model C
     * engagement is signed, the exposure is the company's own balance sheet —
     * on a site-services programme that is six figures of supplier commitment
     * per project, not a theoretical sum.
     *
     * `commencesFrom` is the date delivery begins, which is not the date the
     * model becomes sellable: a contract has to be signed before it can be
     * delivered against, so quoting opens now and delivery commences then. It
     * exists so a document can state the commencement date rather than have
     * somebody remember it.
     */
    offerable: true,
    commencesFrom: "2027-01-04",
    condition:
      "Opened by the director on 22 December 2026 for delivery from 4 January 2027. " +
      "The PI/PL policy recorded against the business insures a consultant and does " +
      "not respond to holding works contracts; cover that answers them must be in " +
      "force before a Model C engagement is signed. Owner: Justin Nseya.",
    notOfferableBecause: null,
    summary:
      "We contract with every supplier and deliver the complete site-services scope " +
      "on one contract. Prime for the site-services system only.",
  },
];

export const OFFERABLE_MODELS = DELIVERY_MODELS.filter((m) => m.offerable);
export const deliveryModel = (id) => DELIVERY_MODELS.find((m) => m.id === id) || null;

/**
 * By code, because the commercial side of the platform has always called them
 * A, B and C. `clientflow.js` holds the payment shape of each — deposits,
 * monthly fees, VAT treatment — and this holds the responsibility map. They
 * are the same three models and must not become two sets of facts, so
 * clientflow resolves through here rather than restating any of it.
 */
export const deliveryModelByCode = (code) =>
  DELIVERY_MODELS.find((m) => m.code === String(code || "").trim().toUpperCase()) || null;

/** "Model A — Advisory". One written form, used wherever a model is named. */
export const deliveryModelLabel = (m) => (m ? `Model ${m.code} — ${m.name}` : "");

/**
 * The one input that tells a deliverable which appointment it is written
 * under, offered to every agent that writes contracting language.
 *
 * NOT REQUIRED, DELIBERATELY. A required field with a default silently
 * answers the question, and the default would be Advisory — so a Management
 * Integrator engagement run by somebody in a hurry would produce a package
 * that puts the enquiry back with the client. Left blank it is blank, and
 * `deliveryBrief` below then forbids the agent from stating who contracts at
 * all and makes it an open decision on the face of the document. A visible
 * gap is recoverable; a confident wrong answer is not.
 *
 * Only the offerable models are listed. A requirements package written under
 * Model C would state that ETABLIX holds the supplier contracts, and that is
 * the one thing the policy in force does not answer.
 */
/**
 * THE TEMPORARY WORKS POSITION, IN ONE PLACE, WITH A STATUS.
 *
 * Same shape as ACCREDITATIONS above, and for the same reason. Whether this
 * company has a temporary works procedure in force and a named Designated
 * Individual is a fact that goes on prequalification questionnaires, where an
 * answer is a declaration. It has to be wrong in neither direction: claiming
 * a procedure that is not signed is a false declaration, and denying one that
 * is loses the gate before the bid is read. The accreditation record learned
 * that twice in three weeks; this one is built knowing it.
 *
 * So nothing hard-codes the position. COMPANY_BRIEF builds its temporary
 * works paragraph from temporaryWorksBrief() below, which reads this, and
 * practitioner.test.mjs checks the briefs against this rather than against
 * words it was written with. Changing the position is one edit here.
 *
 * THE THREE ROLES MOVE INDEPENDENTLY. The Designated Individual is
 * organisation-level and is appointed once. A Temporary Works Co-ordinator is
 * appointed per project, and is NOT appointed here — co-ordinator training is
 * not held, and whether the professional indemnity cover answers a
 * co-ordination appointment has not been confirmed with the broker. Those are
 * recorded in the procedure document's own "what is not yet in place"
 * section, which is where an assessor reads them.
 */
export const TEMPORARY_WORKS = Object.freeze({
  standard: "BS 5975-1:2024",
  document: "business/policies/build-temporary-works.cjs",
  // Signed by the director on 31 December 2026, reported in the same session.
  // Until that signature the procedure was not in force and nothing could
  // claim one — section 11.1 of the document says so in those words.
  procedure: Object.freeze({ inForce: true, since: "2026-12-31" }),
  designatedIndividual: Object.freeze({
    appointed: true, since: "2026-12-31", holder: "Justin Ngolu Nseya MCIOB",
  }),
  coordinator: Object.freeze({
    appointed: false, since: null,
    why: "Recognised Temporary Works Co-ordinator training is not held, and the insurance position for a co-ordination appointment is unconfirmed. Appointed per project, under Appendix A of the procedure, when both are resolved.",
  }),
  supervisor: Object.freeze({ appointed: false, since: null }),
});

/** The temporary works paragraph every agent brief carries, built from the record. */
export function temporaryWorksBrief() {
  const T = TEMPORARY_WORKS;
  const roles =
    "The Designated Individual, Temporary Works Co-ordinator and Temporary Works Supervisor are BS 5975 management roles, not CDM 2015 statutory duty-holders. " +
    "ETABLIX does not design, check or erect temporary works. On a project with an appointed Principal Contractor the project Temporary Works Co-ordinator is normally theirs, and under Models A and B ETABLIX never holds it.";

  const procedure = T.procedure.inForce
    ? `A TEMPORARY WORKS PROCEDURE TO ${T.standard} IS IN FORCE, signed ${T.procedure.since}, and ${T.designatedIndividual.holder} is the appointed DESIGNATED INDIVIDUAL. Both may be stated and both may be entered on a questionnaire.`
    : `THE STANDARD IS ${T.standard}, AND NO TEMPORARY WORKS PROCEDURE IS IN FORCE AND NO DESIGNATED INDIVIDUAL IS APPOINTED: never answer a questionnaire to say either is in place, and never name a person in either role. A questionnaire answer is a declaration. Naming the standard is still correct — what may not be claimed is a procedure kept to it.`;

  const coord = T.coordinator.appointed
    ? `A Temporary Works Co-ordinator is appointed.`
    : `NO TEMPORARY WORKS CO-ORDINATOR AND NO TEMPORARY WORKS SUPERVISOR IS APPOINTED: never write "our Temporary Works Co-ordinator" and never name a person in either role. ${T.coordinator.why}`;

  return `TEMPORARY WORKS. ${roles} ${procedure} ${coord} Say what is true — that temporary works within a package are specified, registered and audited by ETABLIX, and designed, checked and erected by the appointed supplier.`;
}

export const DELIVERY_MODEL_FIELD = {
  name: "delivery_model",
  label: "The appointment — which delivery model this engagement is under",
  type: "select",
  options: ["", ...OFFERABLE_MODELS.map((m) => m.id)],
  labels: ["— not recorded —", ...OFFERABLE_MODELS.map(deliveryModelLabel)],
};

const WHO = { client: "the client", etablix: "ETABLIX" };

/**
 * The appointment, written out as facts for an agent to work from.
 *
 * Not a style note. An agent that does not know who will hold the supplier
 * contracts writes a requirements package that names the wrong contracting
 * party, and that document is issued to the market by the client. So the
 * responsibility rows are stated as facts and the invariants are stated as
 * prohibitions, and both travel with every pass.
 */
export function deliveryBrief(id) {
  const m = deliveryModel(id);
  const invariants = DELIVERY_INVARIANTS.map((x) => `- ${x}`).join("\n");
  if (!m) {
    return `THE APPOINTMENT

No delivery model has been recorded for this engagement. So write nothing that
states who holds the supplier contracts, who pays the suppliers, who runs the
enquiry or who directs mobilisation. Where the document needs one of those, name
it as a decision the client must take and leave it open. Guessing it produces a
document that misstates the commercial arrangement and is issued to the market.

TRUE UNDER EVERY MODEL, WITHOUT EXCEPTION
${invariants}`;
  }
  return `THE APPOINTMENT: ${deliveryModelLabel(m)}

${m.summary}

Under this appointment, and these are facts rather than preferences:
- The supplier contracts are held by ${WHO[m.holdsSupplierContracts]}.
- The suppliers are paid by ${WHO[m.paysSuppliers]}.
- The enquiry and the evaluation are run by ${WHO[m.runsEnquiryAndEvaluation]}.
- Mobilisation and site establishment are directed by ${WHO[m.directsMobilisation]}.
- The interfaces between supplier packages are managed by ${WHO[m.managesPackageInterfaces]}.

Write every requirement, obligation and commercial provision consistently with
those five rows. Naming the wrong contracting party is not a style error: it is
a material misstatement of the commercial arrangement, in a document the client
issues to the market.

TRUE UNDER EVERY MODEL, WITHOUT EXCEPTION
${invariants}`;
}

/**
 * True under every model, without exception. These are not preferences and
 * they are not negotiable in a proposal: they are where the duties lawfully
 * sit. A supplier offering to take any of them on is announcing that he does
 * not understand the regime.
 */
export const DELIVERY_INVARIANTS = [
  "The CDM 2015 Principal Contractor and Principal Designer appointments are the client's. ETABLIX holds neither, under any model. Under Model C, \"prime\" means prime for the site-services system only.",
  "The release decision — what may proceed on site, what stays restricted, and what evidence releases it — is the client's.",
  "Operational authority on a live site — isolations, permits, service interruptions, and who may stop work — belongs to the client or the operator.",
  "Under Advisory and Management Integrator, ETABLIX never holds the client's supply-chain money.",
];

/**
 * The supplier types ETABLIX recruits, as suppliers describe
 * themselves. Registrations select up to CAPABILITIES_MAX of these;
 * older records keep their original single-category string.
 */
export const CAPABILITIES = [
  "Temporary civil-works contractors",
  "Temporary MEP contractors",
  "Modular-building suppliers",
  "Temporary-power companies",
  "Security providers",
  "Catering companies",
  "Waste contractors",
  "Cleaning and facilities companies",
  "Logistics providers",
  "Bus and workforce-transport companies",
  "Water and sewage specialists",
  "Camp and accommodation suppliers",
  "Fencing and hoarding contractors",
  "Traffic-management providers",
  "Trackway and ground-protection specialists",
  "Plant and equipment hirers",
  "Site connectivity and telecoms providers",
  "Site medical and first-aid providers",
  "Temporary-works designers",
  "Maintenance and fault-response teams",
  "Environmental and closeout specialists",
];

export const CAPABILITIES_MAX = 5;

export const LEAD_STATUS = ["new", "contacted", "qualified", "won", "lost"];

export const APPLICATION_STATUS = [
  "submitted",
  "under_review",
  // The supplier has been told what is missing and the ball is with them.
  // Deliberately NOT a decision: it is neither prequalified nor declined, and
  // the shortlist filters admit only "prequalified" and "approved", so a
  // registration sitting here cannot reach an enquiry by accident. It leaves
  // this state when a person records an assessment, never on its own.
  "information_requested",
  "prequalified",
  "approved",
  "declined",
  "restricted",
];

export const PROJECT_STATUS = [
  "preconstruction",
  "mobilization",
  "in_progress",
  "closeout",
  "completed",
];

export const INSPECTION_STATUS = ["scheduled", "in_progress", "passed", "failed"];

export const NCR_SEVERITY = ["minor", "major", "critical"];
