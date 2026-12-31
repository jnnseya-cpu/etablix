/**
 * ETABLIX — Temporary Works Procedure. Word and PDF.
 *
 *   node business/policies/build-temporary-works.cjs
 *
 * THE DOCUMENT IS THE APPOINTMENT. BS 5975 asks an organisation for a
 * temporary works procedure and a Designated Individual who maintains it, and
 * for a company with one director those are not two documents. Section 3
 * carries the appointment and the signature block at the end is what makes it
 * true — so until this is signed and dated, no Designated Individual is
 * appointed and nothing may say one is. Section 11 says exactly that.
 *
 * DELIBERATELY NOT A DESIGN PROCEDURE. ETABLIX designs no temporary works,
 * checks none and erects none. A procedure describing a design office this
 * company does not have would fail at the first question an assessor asks,
 * which is "show me the designer". What this company does is specify, procure,
 * register and audit, and the procedure is written to that.
 *
 * THE TWC PRO-FORMA IS AN APPENDIX because it recurs. The Designated
 * Individual is appointed once at organisation level; a Temporary Works
 * Co-ordinator is appointed per project, and from 4 January 2027 under Model C
 * that will be every project. A role appointed by email is a role nobody can
 * evidence at a selection stage.
 */
const B = require("./brand.cjs");

const ISSUE_DATE = new Date();
const fmt = (dt) => dt.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
const ISSUE = fmt(ISSUE_DATE);
const REVIEW = fmt(new Date(ISSUE_DATE.getFullYear() + 1, ISSUE_DATE.getMonth(), ISSUE_DATE.getDate()));

// The date the director signed it, and the signature image he supplied for
// the purpose. Declared here because the control table on the cover uses it.
const SIGNED = "31 December 2026";
const SIG = require("path").join(__dirname, "../../brand/signature/justin-nseya-signature.png");

const REV = "1";
const d = B.doc({
  slug: "Temporary-Works-Procedure",
  running: "Temporary Works Procedure",
  kicker: "TEMPORARY WORKS",
  title: "PROCEDURE",
  sub: "to BS 5975-1:2024, for a company that specifies temporary works and designs none",
  rev: REV,
  control: [
    ["Document", "Temporary Works Procedure, incorporating the appointment of the Designated Individual"],
    ["Revision", REV],
    ["Standard", "BS 5975-1:2024"],
    ["Date of issue", ISSUE],
    ["Next review", REVIEW],
    ["Designated Individual", "Justin Ngolu Nseya MCIOB, Managing Director — appointed " + SIGNED],
    ["Owner", "Justin Ngolu Nseya MCIOB, Managing Director"],
    ["Approved by", "Justin Ngolu Nseya MCIOB, Managing Director, on behalf of the board"],
    ["Applies to", "Every ETABLIX engagement whose scope contains temporary works, under any delivery model"],
  ],
});
const { p, rich, h1, h2, bullet, richBullet, note, fillIn, table, pageBreak, approval, signature } = d;

/* 1 ----------------------------------------------------------------- */
h1("1. What this procedure is, and the one thing it is not");
rich([
  { t: "This is the temporary works procedure of JNN GLOBAL LTD, trading as ETABLIX, kept to BS 5975-1:2024. ", b: true },
  { t: "It sets out how temporary works within an ETABLIX scope are specified, registered, checked and permitted, and who does each of those things." },
]);
p("It is not a design procedure. ETABLIX designs no temporary works, checks no temporary works design and erects nothing. Every design in an ETABLIX scope is produced by the appointed supplier or their engineer, checked independently to a stated category, and permitted by a named Temporary Works Co-ordinator. This procedure governs what ETABLIX requires, records and audits.");

h2("1.1 These roles are not statutory duty-holders");
p("The Designated Individual, Temporary Works Co-ordinator and Temporary Works Supervisor are management roles defined in BS 5975-1:2024. They are not appointments under the Construction (Design and Management) Regulations 2015, which names the client, the principal designer, the principal contractor, designers and contractors. Holding a BS 5975 role transfers no CDM duty, and accepting one is not accepting a statutory appointment.");
note("The distinction matters commercially as well as legally. Several ETABLIX clients hold the principal contractor and principal designer appointments themselves. A supplier whose documents blur the two reads as competing for its own customer's role, which is the fastest way off a tender list.");

/* 2 ----------------------------------------------------------------- */
h1("2. The shape of this company, and why the procedure is short");
p("ETABLIX has one working director and no other employees. It owns no plant, holds no direct labour and employs no temporary works designer. A procedure describing a design office this company does not have would fail at the first question an assessor asks, which is to see the designer.");
rich([
  { t: "What this company does with temporary works is specify it, procure it, register it and audit it. ", b: true },
  { t: "That is a smaller set of duties than a main contractor's and it is stated as such rather than dressed up." },
]);

h2("2.1 The site-services scope contains real temporary works");
p("Treating a site establishment as though it contained no temporary works is the commonest way this is missed. Within a typical ETABLIX scope the following are temporary works and are managed under this procedure:");
bullet("The working platform or piling mat beneath the compound, and beneath crane and telehandler standings.");
bullet("Foundations and bases to accommodation and welfare units, including stacked and multi-storey modular arrangements.");
bullet("Hardstandings and lifting positions used to set units down.");
bullet("Hoarding and site fencing, where wind loading governs the design.");
bullet("Access stairs, landings and scaffold serving stacked units.");
bullet("Bases and bunds to generators, fuel tanks, water tanks and effluent storage.");
bullet("Excavation and trench support to drainage, attenuation and service runs.");
bullet("Haul roads, crossings and temporary surfacing within and into the compound.");
note("A compound that appears on no temporary works register is a gap in the project's arrangements, not an exception to them. Where ETABLIX finds one it is raised in writing to the appointed Temporary Works Co-ordinator and to the client, and recorded under section 8.");

/* 3 ----------------------------------------------------------------- */
h1("3. Roles, and the appointment made by this document");

h2("3.1 Designated Individual");
rich([
  { t: "Justin Ngolu Nseya MCIOB, Managing Director, is appointed Designated Individual for JNN GLOBAL LTD trading as ETABLIX ", b: true },
  { t: "with effect from " + SIGNED + ", by the signature at section 12. The appointment is organisation-level and is not project-specific." },
]);
p("The Designated Individual:");
bullet("establishes and maintains this procedure, and is the only person who may change it;");
bullet("appoints a Temporary Works Co-ordinator where this procedure requires one, in writing, using the pro-forma at Appendix A;");
bullet("satisfies himself that any person appointed to a role under this procedure is competent for it, and records the evidence;");
bullet("reviews the temporary works position at each engagement gate, and on any change to the scope;");
bullet("has the authority to stop an ETABLIX-procured temporary works activity, and to refuse to issue a scope that does not meet section 7.");

h2("3.2 Temporary Works Co-ordinator — who holds it, by delivery model");
p("The Temporary Works Co-ordinator role is held differently under each ETABLIX delivery model, and the difference is a contracting one rather than a technical one.");
table([26, 74], ["Model", "Who co-ordinates temporary works in the ETABLIX scope"], [
  ["Model A — Advisory",
   "Nobody at ETABLIX. ETABLIX writes the requirement and issues the documents; the client procures and the appointed contractor co-ordinates. ETABLIX states in the requirement who must hold the role."],
  ["Model B — Management Integrator",
   "The project Temporary Works Co-ordinator, who is normally the principal contractor's. ETABLIX does not hold the role. ETABLIX assures the arrangement under section 8 and escalates what it does not evidence."],
  ["Model C — Prime Service Contractor, delivery from 4 January 2027",
   "ETABLIX appoints a Temporary Works Co-ordinator for the site-services scope only, who co-ordinates the suppliers' designs and the interfaces between them, and who reports into the project Temporary Works Co-ordinator. ETABLIX does not take the project-wide role."],
]);
rich([
  { t: "Under no model does ETABLIX take the project-wide Temporary Works Co-ordinator appointment, ", b: true },
  { t: "and under no model does it design or check a temporary works design. Where a client asks ETABLIX to take either, it is a separate, priced and insured appointment and this procedure does not cover it." },
]);

h2("3.3 Temporary Works Supervisor");
p("A Temporary Works Supervisor is appointed, by the same pro-forma, where the Temporary Works Co-ordinator cannot be present for the duration of an operation, or where the scale of a site makes continuous supervision by one person unrealistic. The Supervisor supervises on site and reports to the Co-ordinator; the Co-ordinator keeps the duty.");

/* 4 ----------------------------------------------------------------- */
h1("4. The temporary works register");
p("Every temporary works item in an ETABLIX scope appears on a register before it is designed, and the register is maintained for the life of the engagement. One register per engagement, owned by a named person.");
table([32, 68], ["Field", "What it records"], [
  ["Reference", "A unique item reference used on the design, the check certificate and both permits."],
  ["Description and location", "What it is and where, in terms a person on site would use."],
  ["Design risk category", "Assessed from the consequence of failure, under BS 5975-1:2024."],
  ["Design check category", "0 to 3, set from the risk category — see section 6."],
  ["Designer", "Named individual and their organisation."],
  ["Checker", "Named individual and their organisation, and the category they are checking at."],
  ["Co-ordinator", "The named Temporary Works Co-ordinator for the item."],
  ["Permit to load", "Reference and date of issue, which must precede the load."],
  ["Permit to strike", "Reference and date of issue."],
  ["Status", "Designed, checked, permitted, loaded, struck, removed."],
]);
note("A register owned by a department is owned by nobody. The field that is most often left as a team name is the co-ordinator, and it is the one that makes every other field actionable.");

/* 5 ----------------------------------------------------------------- */
h1("5. Design brief and design");
p("No temporary works design is produced without a written design brief. The brief states the loads, the ground conditions assumed, the duration, the sequence of loading and striking, the constraints and the interfaces. Where ETABLIX writes the scope, the design brief requirement is in it; where ETABLIX does not, ETABLIX confirms a brief exists before the item is accepted onto the register.");
p("The designer is the supplier's, or an engineer the supplier appoints. ETABLIX records who they are and requires evidence of their competence and professional indemnity cover for the design. ETABLIX does not approve a design, and says so in writing where a supplier asks it to: approval of a temporary works design by a party that did not produce or check it is a signature with nothing behind it.");

/* 6 ----------------------------------------------------------------- */
pageBreak();
h1("6. The design check, and its category");
p("Every temporary works design is independently checked before it is loaded. The check category is set from the risk category of the item, and the independence required of the checker rises with it.");
table([14, 46, 40], ["Category", "Broadly", "Independence the checker must have"], [
  ["0", "Restricted to standard solutions", "May be another member of the design team."],
  ["1", "Simple designs", "A person who took no part in that design; may be in the same team."],
  ["2", "More complex or involved designs", "A person from a separate team within the organisation, who took no part in the design."],
  ["3", "Complex or innovative designs", "A person from a separate organisation."],
]);
rich([
  { t: "The definitive wording of each category is in BS 5975-1:2024 and is taken from the standard, not from this table or from memory. ", b: true },
  { t: "The table is here so that a scope writer states a category at all; the standard decides what the category means." },
]);
p("A category is an engineering judgement about the consequence of failure, not a form field. Where the risk category and the check category do not correspond, the item does not proceed, and the mismatch is recorded on the register with the reason.");

h2("6.1 The four failures this section exists to prevent");
p("In each of these the register is full and the structure is unverified, and the register is what anybody looks at:");
bullet("A design checked by its own author.");
bullet("A check carried out at a lower category than the risk of the thing designed.");
bullet("A permit to load issued after the load.");
bullet("A register owned by a department rather than by a named person.");

/* 7 ----------------------------------------------------------------- */
h1("7. What every ETABLIX scope requires of a supplier");
p("These clauses go into the output specification or supplier enquiry pack for any package containing temporary works. A requirement that says the works will be \u201cdesigned and checked by a competent person\u201d and stops there is not a requirement and is not issued.");
bullet("The temporary works items in the package, listed, each with its design risk category and its design check category.");
bullet("A design brief for each, and the design produced to it.");
bullet("An independent check at or above the stated category, with the checker named and their independence evidenced.");
bullet("The Temporary Works Co-ordinator for the package named by role and organisation.");
bullet("A permit to load issued before any load is applied, and a permit to strike before any element is removed.");
bullet("Entry on the project temporary works register before loading.");
bullet("Inspection and maintenance regime for the duration, and the trigger for re-inspection after an adverse event.");
bullet("The design life and the assumed duration, and what happens if the item is required beyond it.");

/* 8 ----------------------------------------------------------------- */
h1("8. Assurance — what ETABLIX actually checks");
p("ETABLIX audits the register rather than the design. The audit tests four things, and each is a real failure rather than a paperwork observation:");
bullet("that the checker is independent of the designer at the category stated;");
bullet("that the check category corresponds to the risk category of the item;");
bullet("that each permit to load was issued before the load it permits;");
bullet("that the register has a named co-ordinator rather than a department.");
p("Findings are reported to the client and to the appointed Temporary Works Co-ordinator, with what was checked, what was not, and the consequence of each finding. ETABLIX does not close a finding on a supplier's assurance alone; it closes on the evidence the finding asked for.");
note("ETABLIX has not yet performed a client engagement. Every process in this document is designed and none is proven in delivery. That is stated here rather than discovered by an assessor, and it changes on the first engagement.");

/* 9 ----------------------------------------------------------------- */
h1("9. Change");
p("A temporary works design is revisited, and the item returns to section 6, whenever any of the following changes: the loads, the ground conditions, the sequence, the duration beyond the design life, the position, or the supplier. A change agreed on site and not returned through the register is the point at which the register stops describing the site.");

/* 10 ---------------------------------------------------------------- */
h1("10. Competence and training");
p("Nobody is appointed to a role under this procedure without evidence of competence for that role, recorded by the Designated Individual. For the roles this company appoints, the expected training is:");
table([34, 66], ["Role", "Expected training and experience"], [
  ["Designated Individual", "Sufficient seniority and authority to enforce this procedure, and an understanding of BS 5975-1:2024 and of the design check categories. Temporary works co-ordinator training is the usual evidence."],
  ["Temporary Works Co-ordinator", "Recognised Temporary Works Co-ordinator training, and experience proportionate to the complexity of the scope co-ordinated."],
  ["Temporary Works Supervisor", "Recognised Temporary Works Supervisor training, and site experience of the operations supervised."],
]);
p("Training currency is reviewed at each annual review of this procedure and before any appointment is made.");

h2("10.1 What is held today");
table([44, 56], ["Person and training", "Status"], [
  ["Justin Ngolu Nseya MCIOB — Temporary works general awareness, CITB Site Safety Plus",
   "Completed 30 December 2026. Valid to 31 December 2031. Certificate held by the company and produced on request."],
  ["Justin Ngolu Nseya MCIOB — Temporary Works Co-ordinator",
   "Not held. See section 11.3."],
  ["Temporary Works Supervisor", "Nobody holds it, and nobody is appointed to the role."],
]);
note("Awareness training is not co-ordinator training and is not offered as though it were. It establishes that the Designated Individual understands the standard, the categories and the permit regime well enough to maintain this procedure and to judge a supplier's arrangements. It does not qualify anybody to co-ordinate temporary works on a site, and section 3.2 does not rely on it for that.");

/* 11 ---------------------------------------------------------------- */
pageBreak();
h1("11. What is not yet in place");
p("Each item below is the correct position for this company today and carries the trigger that changes it. Each can be checked in minutes, so a document that claimed otherwise would fail at the first search.");

h2("11.1 The procedure is in force, and what that does and does not permit");
rich([
  { t: "Signed " + SIGNED + ". ", b: true },
  { t: "A temporary works procedure to BS 5975-1:2024 is in force and a Designated Individual is appointed. Both may be stated, and both may be entered on a prequalification questionnaire." },
]);
p("This section said the opposite until that date, in those words: until the signature at section 12 was completed, no Designated Individual was appointed and nothing could state or imply that either was in place. That was correct while it was unsigned, and an answer given on a form is a declaration either way \u2014 which is why the position lives in shared/constants.js and is read from there rather than remembered.");
p("What it does NOT permit is anything in 11.2, 11.3 and 11.4 below. A procedure in force is not a co-ordinator, and the gap between them is where an overclaim would sit.");

h2("11.2 No Temporary Works Co-ordinator is appointed");
p("No person holds a Temporary Works Co-ordinator or Temporary Works Supervisor appointment in this company. Under Models A and B none is required, because the role sits with the appointed contractor. Under Model C one must be appointed, named and evidenced as competent before the first engagement commences.");
fillIn("Trigger: before the first Model C appointment commences on or after 4 January 2027. Owner: Justin Ngolu Nseya.");

h2("11.3 Co-ordinator training is not held; awareness is");
rich([
  { t: "Temporary works general awareness is held ", b: true },
  { t: "— CITB Site Safety Plus, completed 30 December 2026, valid to 31 December 2031, recorded at section 10.1. " },
  { t: "Recognised Temporary Works Co-ordinator training is NOT held", b: true },
  { t: ", and until it is, no Temporary Works Co-ordinator appointment is made under section 3.2 and no such role is offered to a client. Awareness is not co-ordinator training and the gap is stated rather than blurred." },
]);
fillIn("Trigger: Temporary Works Co-ordinator training before a Model C appointment relies on an ETABLIX co-ordinator. Record the course, the provider and the date at section 10.1 on completion. Owner: Justin Ngolu Nseya.");

h2("11.4 The insurance position for a co-ordination role is unconfirmed");
rich([
  { t: "The professional indemnity and public liability cover in force, \u00a35,000,000 each, insures a consultant. ", b: true },
  { t: "Whether it responds to a Temporary Works Co-ordinator appointment \u2014 which carries a co-ordination liability rather than an advisory one \u2014 has not been confirmed with the broker. Until it is, no Temporary Works Co-ordinator appointment is accepted or offered, under Model C or otherwise." },
]);
fillIn("This is the same question as the cover required for holding works contracts under Model C and belongs in the same conversation with the broker, not a second one. Owner: Justin Ngolu Nseya. Before the first Model C appointment is signed.");

h2("11.5 No ISO 45001 or ISO 9001 certification");
p("This procedure is the company's own and certifies to no ISO standard. Constructionline Gold, held, carries the Common Assessment Standard developed with Build UK and an SSIP certificate from Once For All Health & Safety; neither is an ISO equivalent and neither is offered as one.");

/* 12 ---------------------------------------------------------------- */
pageBreak();
h1("12. Approval, and the appointment of the Designated Individual");
rich([
  { t: "By signing below I approve this procedure on behalf of the board of JNN GLOBAL LTD and accept appointment as Designated Individual ", b: true },
  { t: "for the purposes of BS 5975-1:2024, with the duties at section 3.1." },
]);
p("This procedure is reviewed annually, on any material change to the business or the services it procures, and after any temporary works incident or near miss in a scope it governs. Each revision states the period it covers, and earlier revisions are retained rather than replaced.", { after: 300 });
/*
 * THE SIGNATURE IS TYPESET ONLY WHERE THE IMAGE IS PRESENT.
 *
 * brand/signature/ is git-ignored, so a clone of this repository does not
 * carry the director's signature and this builds the same document with a
 * signature line instead. That is deliberate: a signature image in version
 * control can be lifted by anyone with read access and applied to anything,
 * and the executed originals belong with the business rather than beside the
 * code that formats them.
 *
 * The procedure is in force either way — that fact lives in TEMPORARY_WORKS
 * in shared/constants.js, not in whether this file can find a PNG.
 */
if (require("fs").existsSync(SIG)) {
  signature(SIG, { mm: 48 });
  p("Justin Ngolu Nseya MCIOB", { after: 40 });
  p("Managing Director, and Designated Individual", { after: 40 });
  p("Signed " + SIGNED, { after: 300 });
} else {
  p("Signed  ..............................................................", { after: 140 });
  p("Name  Justin Ngolu Nseya MCIOB", { after: 60 });
  p("Position  Managing Director, and Designated Individual", { after: 60 });
  p("Date  " + SIGNED, { after: 140 });
  note("This copy was built without the signature image, which is not kept in version control. The procedure was signed on " + SIGNED + " and is in force; the executed original is held by the business and produced on request.");
}

/* Appendix A --------------------------------------------------------- */
pageBreak();
h1("Appendix A — Appointment of a Temporary Works Co-ordinator or Supervisor");
p("Completed and signed by the Designated Individual for each project. A role appointed by email is a role nobody can evidence at a selection stage.");
table([32, 68], ["Field", "Entry"], [
  ["Project", ""],
  ["Engagement reference", ""],
  ["Delivery model", "A Advisory / B Management Integrator / C Prime Service Contractor"],
  ["Role appointed", "Temporary Works Co-ordinator / Temporary Works Supervisor"],
  ["Name and position", ""],
  ["Scope of the appointment", "The ETABLIX site-services scope only. Not the project-wide role."],
  ["Reports to", "The project Temporary Works Co-ordinator, named:"],
  ["Evidence of competence", "Course, provider, date; and relevant experience."],
  ["Limits", "Does not design or check temporary works. Does not hold a CDM 2015 appointment."],
  ["Effective from", ""],
  ["Appointment ends", ""],
]);
p("", { after: 200 });
p("Appointed by  ..............................................................   Date  ....................................", { after: 140 });
p("Justin Ngolu Nseya MCIOB, Designated Individual", { after: 240 });
p("Accepted by  ..............................................................   Date  ....................................", { after: 140 });
p("I accept this appointment and confirm I am competent for it.", { after: 60 });

d.build().catch((err) => { console.error(err); process.exit(1); });
