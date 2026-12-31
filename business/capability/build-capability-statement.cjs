/**
 * ETABLIX — Capability Statement. Word and PDF.
 *
 *   node business/capability/build-capability-statement.cjs
 *
 * REPLACES A DESIGNED DECK THAT HAD NO SOURCE. The previous capability
 * statement was a twelve-page landscape presentation, 8.5 MB, built outside
 * this repository. Nothing here could regenerate it, so when the branding
 * changed on 31 December 2026 it could not be corrected — only unlinked. A
 * document the business cannot rebuild is a document that goes stale and
 * stays stale.
 *
 * It also said "Part of the Groupe Nseya structure" on page 9, one slide
 * before the slide headed "check us before you believe us", and it predated
 * 14 December so it said nothing about Constructionline Gold on the very
 * page a buyer screens.
 *
 * A4 PORTRAIT, NOT A DECK, AND THAT IS THE POINT. The reader this is written
 * for was named on the contact page: somebody "preparing a framework
 * submission or a supplier questionnaire". That person prints it, files it
 * and attaches it to a bid return. A landscape deck is for presenting at
 * somebody; this is for being read, checked and kept. It is built from the
 * same brand.cjs as the thirteen policy documents, so it cannot drift from
 * them and a branding change is one rebuild.
 *
 * Every substantive argument from the deck is carried over. What changed is
 * the entity wording, the accreditations, and Model C.
 */
const B = require("../policies/brand.cjs");

const ISSUE_DATE = new Date();
const fmt = (dt) => dt.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
const ISSUE = fmt(ISSUE_DATE);
const REVIEW = fmt(new Date(ISSUE_DATE.getFullYear(), ISSUE_DATE.getMonth() + 6, ISSUE_DATE.getDate()));

const REV = "2";
const d = B.doc({
  slug: "Capability-Statement",
  running: "Capability Statement",
  kicker: "CAPABILITY",
  title: "STATEMENT",
  sub: "one accountable partner for the temporary site environment",
  rev: REV,
  outDir: __dirname,
  kind: "capability",
  draftNote: false,
  control: [
    ["Document", "Capability Statement"],
    ["Revision", REV + " — replaces the presentation issued November 2026"],
    ["Date of issue", ISSUE],
    ["Next review", REVIEW],
    ["Legal entity", "JNN GLOBAL LTD, registered in England and Wales, company number 15405437"],
    ["Trading names", "ETABLIX (site services) · Nseya Group Construction · JNseya Construction Consultant"],
    ["Registered office", "Groupe Nseya House, Kingstanding, Birmingham B44 8DJ"],
    ["Issued by", "Justin Ngolu Nseya MCIOB, Founder and Managing Director"],
    ["Written for", "Transmission owners, OEMs and principal contractors procuring site establishment and workforce accommodation"],
  ],
});
const { p, rich, h1, h2, bullet, richBullet, note, fillIn, table, pageBreak } = d;

/* 1 ----------------------------------------------------------------- */
h1("1. What ETABLIX is, and what it is not");
rich([
  { t: "ETABLIX plans, procures, integrates and controls the temporary site environment and workforce accommodation around the permanent works, from first mobilisation to final reinstatement. ", b: true },
  { t: "It is one accountable partner for a scope that is normally bought as fifteen to twenty-five separate contracts." },
]);
rich([
  { t: "It is NOT a main contractor. ", b: true },
  { t: "It does not build, design or commission the permanent asset and it does not compete with the contractor who does. Your teams deliver the asset; the late cabin supplier, the under-sized generator and the broken toilet at seven in the morning become ours, contractually." },
]);
note("ETABLIX is a trading name of JNN GLOBAL LTD, company 15405437 — one registered company, with no holding company and no subsidiary. Nseya Group Construction and JNseya Construction Consultant are trading names of the same company. Companies House will show you one entity, which is what it should show you.");

/* 2 ----------------------------------------------------------------- */
h1("2. The problem this removes");
rich([
  { t: "The project rarely fails because a supplier is incompetent. It fails because nobody owns the complete system.", b: true },
]);
p("A major site buys its temporary environment as fifteen to twenty-five separate contracts — cabins, power, water, welfare, security, cleaning, catering, transport, waste, accommodation. Each supplier does exactly what its order says. The seams between them belong to no one.");
bullet("The generator is sized to a village layout nobody updated.");
bullet("The gatehouse data link sits between two contracts.");
bullet("The cabins arrive before their power does.");
p("Each failure is discovered in the week you needed it working, and it is discovered by your site team. The cost lands as mobilisation delay, preliminaries escalation, and senior delivery hours spent as the human middleware between suppliers — none of it visible on any single package budget.");

h2("2.1 The problem, counted");
p("A typical mid-size site set-up, mapped as one system rather than as a list of orders:");
table([30, 70], ["Measure", "Typical mid-size site establishment"], [
  ["Packages", "18"],
  ["Interfaces between them", "41"],
  ["Interfaces with no owner", "9"],
]);
p("One of the nine, in full, so the kind of thing this means is concrete rather than rhetorical:");
note("IF-07 — generator sizing against village load. The power package is sized against the original accommodation layout. The village has since grown by two cabin rows. No line in either contract makes anyone responsible for reconciling the two. It surfaces in week three of mobilisation as \u201cno power to block C\u201d, and by then it costs programme rather than paperwork.");
rich([
  { t: "That model is illustrative, built from tier-one delivery experience. It is not a client's data, and it is not offered as a benchmark. ", i: true },
  { t: "Your site's real register is mapped in ten working days — section 10.", i: true },
]);

/* 3 ----------------------------------------------------------------- */
h1("3. The scope, as one system");
p("Five stages, one contract, one point of accountability, one live view:");
table([20, 80], ["Stage", "What it covers"], [
  ["Plan", "Design and planning: temporary works requirements to BS 5975-1:2024, utility surveys, site and logistics design."],
  ["Procure", "Output specifications, package boundaries, enquiry documents, tender evaluation and award recommendation."],
  ["Integrate", "Establish the site: enabling civils, trackway and wheel-wash, fencing, hoarding and signage, Chapter 8 traffic management."],
  ["Operate & control", "Security and access, catering and living services, cleaning and soft FM, waste and recycling, site medical, logistics and materials handling, workforce transport, maintenance and fault response."],
  ["Demobilise & reinstate", "Environmental control and monitoring, demobilisation, reinstatement and closeout evidence."],
]);
p("Across those stages the technical scope divides into six groups:");
table([32, 68], ["Group", "Included"], [
  ["Design and planning", "Temporary works engineering, utility surveys, site and logistics design"],
  ["Establish the site", "Enabling civils, trackway, wheel-wash, fencing, hoarding, signage, traffic management"],
  ["Utilities and connectivity", "Power, generators and fuel, temporary MEP, water, wastewater and sanitation, IT and telecoms"],
  ["Buildings and equipment", "Modular buildings and site cabins, camp and worker accommodation, plant, equipment and furniture hire"],
  ["Operate the site", "Security, catering, cleaning, waste, site medical, logistics, workforce transport, fault response"],
  ["Closeout", "Environmental monitoring, demobilisation, reinstatement, closeout evidence"],
]);
note("Temporary works within any ETABLIX scope are specified, registered and audited by ETABLIX, and designed, checked and erected by the appointed supplier to BS 5975-1:2024 with a stated design check category. ETABLIX designs none of it and checks none of it, and says so in the specification rather than leaving it to be assumed.");

/* 4 ----------------------------------------------------------------- */
h1("4. How it runs — an operating system, not a promise");
richBullet([
  { t: "An interface register with a name against every seam. ", b: true },
  { t: "Each of the thirty to fifty interfaces on your site gets an owner, in writing, before mobilisation — the register your site team wishes existed." },
]);
richBullet([
  { t: "Mobilisation gates. ", b: true },
  { t: "Defined readiness checks that catch mismatches on paper, weeks before they can cost programme on the ground." },
]);
richBullet([
  { t: "Suppliers paid on earned value, never on bare invoices. ", b: true },
  { t: "Measured quantities, inspections and evidence gate every payment; performance below threshold triggers commercial review automatically." },
]);
richBullet([
  { t: "One live dashboard, one weekly report. ", b: true },
  { t: "Every service, supplier and interface in a single view your directors can open — delivered on CONSTRUX, the operating platform this business built and runs. Your team gets a seat, not a PDF." },
]);

/* 5 ----------------------------------------------------------------- */
h1("5. Workforce villages, run as one operated service");
p("A village is not a stack of cabins. It is beds, welfare ratios, kitchens, laundry, security, housekeeping, occupancy management and resident experience, operating as one service every day of the programme.");
table([30, 70], ["", ""], [
  ["Demand-modelled, not guessed", "Beds, welfare and utilities sized from your workforce curve and shift pattern, with the calculation basis shown, and capacity re-checked against occupancy as the programme moves."],
  ["Compliance you can evidence", "Welfare standards, food and water safety, fire assurance and accommodation inspections, documented continuously, because your name is on the site."],
  ["One accountable manager", "A named ETABLIX village manager owns occupancy, defects, complaints and every service provider, so your site team stops fielding the noise."],
  ["Productivity protected", "A workforce that sleeps, eats and moves well turns up and stays. On remote programmes the village is the retention plan."],
]);

/* 6 ----------------------------------------------------------------- */
pageBreak();
h1("6. Three delivery models — you choose how much transfers");
table([22, 44, 34], ["Model", "What it is", "Fits when"], [
  ["A — Advisory",
   "ETABLIX defines the complete site-services solution: requirements packages, interface matrix, procurement documents, tender evaluation. You contract and pay suppliers directly.",
   "Your team wants to keep commercial control but stop designing the temporary works from scratch. Fixed fee, defined deliverables."],
  ["B — Management Integrator",
   "ETABLIX runs the complete site-services system on your behalf — coordination, interfaces, supplier performance, the village, the dashboard — while supplier contracts stay with you.",
   "You want one accountable manager for the site environment and your site leadership back on the permanent works."],
  ["C — Prime Service Contractor",
   "ETABLIX contracts the supply chain and delivers the complete site-services scope: one contract, one price built as a transparent stack, contingency governed against a joint risk register.",
   "You want single-point accountability for the whole temporary environment, priced openly."],
]);
rich([
  { t: "Delivery under Model C commences on 4 January 2027. ", b: true },
  { t: "An appointment may be agreed, scoped and priced before that date to commence on or after it. Models A and B run today." },
]);
rich([
  { t: "A deliberate discipline: prime means prime for the SITE-SERVICES SYSTEM only, ", b: true },
  { t: "never for the permanent works, and never \u201cPrincipal Contractor\u201d by accident. Duties under the Construction (Design and Management) Regulations 2015 are taken only by explicit, priced and insured appointment. If ETABLIX ever holds one, it will be because you and we decided so in writing." },
]);

/* 7 ----------------------------------------------------------------- */
h1("7. Who is behind it");
rich([
  { t: "Justin Ngolu Nseya MCIOB", b: true },
  { t: ", Founder and Managing Director. A Chartered Member of the Chartered Institute of Building." },
]);
p("Inside a tier-one grid business he wrote single-contractor site-services requirement packages and workforce-village specifications himself — weeks of senior delivery time spent specifying cabins, utilities and welfare instead of delivering the project. That experience is why ETABLIX exists: the industry buys site services in pieces, and somebody has to own the whole of that system.");
p("Background spans grid infrastructure, offshore wind, rail and major public programmes, including construction subcontract management for a global grid-technology contractor across the UK, Ireland and Europe; an offshore wind connection programme; National Grid infrastructure projects; Programme Delivery Manager at the West Midlands Combined Authority; Senior Project Manager at Mott MacDonald; and Project Manager at Turner & Townsend.");
note("Professional experience is provided as background and does not imply endorsement by any former employer or client. No former client is named as a reference in this document, and none will be without their written agreement.");

/* 8 ----------------------------------------------------------------- */
h1("8. Check us before you believe us");
p("You are being asked to concentrate risk with one counterparty. Everything needed to verify that is here, and every item can be checked independently.");
table([26, 74], ["", ""], [
  ["Legal identity",
   "JNN GLOBAL LTD, registered in England and Wales, company number 15405437. Registered office: Groupe Nseya House, Kingstanding, Birmingham B44 8DJ. Look it up on the Companies House register rather than taking this page's word for it."],
  ["Insurance",
   "Professional indemnity and public liability, \u00a35,000,000 each, in force since 26 October 2026. Certificates are provided with every proposal, before you sign anything."],
  ["Accreditation",
   "Constructionline Gold, held since 14 December 2026, carrying the Common Assessment Standard developed with Build UK — the standard that superseded PAS 91 — and an SSIP certificate from Once For All Health & Safety. References are supplied on request."],
  ["Registration",
   "Registered on the Central Digital Platform; the share code is available on request. ICO registration C2089949."],
  ["The person",
   "The founder is a Chartered Member of the CIOB with a public delivery history. Verify him independently."],
  ["The product",
   "The specimen deliverable at etablix.com/diagnostic-sample is the actual report format, watermarked and public — not a description of one."],
]);

/* 9 ----------------------------------------------------------------- */
h1("9. What is not yet in place");
p("Each item below is the correct position for this business today and carries the trigger that changes it. Each can be checked in minutes, so a document claiming otherwise would fail at the first search.");
richBullet([
  { t: "No ISO 9001, 14001 or 45001 certification. ", b: true },
  { t: "Constructionline Gold is not offered as an equivalent: it assesses quality and environmental arrangements and certifies to no ISO standard. ISO is bought when a specific requirement calls for it rather than in advance, and that is said on a form rather than leaving the field blank." },
]);
richBullet([
  { t: "No employers' liability insurance, correctly. ", b: true },
  { t: "The only employee is the director, who holds a majority of the issued share capital, so the company is exempt under the Employers' Liability (Compulsory Insurance) Act 1969. Cover is arranged the day anyone else is engaged." },
]);
richBullet([
  { t: "No completed client engagement yet. ", b: true },
  { t: "Every process in this document is designed and none is proven in delivery. That is stated here rather than discovered by an assessor, and it changes on the first engagement." },
]);
richBullet([
  { t: "No borrowed credibility. ", b: true },
  { t: "You will not find stock-photo testimonials, logos of companies that are not clients, or case studies this business did not deliver. It is a new company at the start of its record; when proof is published it will be real proof. We would suggest holding every contractor you evaluate to the same standard." },
]);

/* 10 ---------------------------------------------------------------- */
h1("10. The first step — a Site Systems Diagnostic");
rich([
  { t: "Fixed fee. Defined deliverable. Ten working days. Yours to keep.", b: true },
]);
p("Pick one live or upcoming site. In ten working days you receive the map your delivery team wishes it had:");
bullet("Every temporary-works and accommodation package, mapped as one system.");
bullet("Every interface between them — and every one with no owner.");
bullet("The mobilisation gates that catch the gaps before they cost programme.");
bullet("Prioritised decisions for your team, whoever you appoint to act on them.");
p("No lock-in, no obligation, and no \u201ccall to discuss pricing\u201d. The report is yours whether or not we ever work together. The format is public and watermarked at etablix.com/diagnostic-sample, so you can see exactly what you are buying before we speak.");

p("", { after: 240 });
table([26, 74], ["", ""], [
  ["Enquiries", "contact@etablix.com · +44 7493 216101"],
  ["Web", "etablix.com"],
  ["Entity", "ETABLIX, part of Nseya Group Construction — a trading name of JNN GLOBAL LTD, company 15405437"],
]);

d.build().catch((err) => { console.error(err); process.exit(1); });
