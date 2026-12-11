/**
 * TWO HUNTS, ONE QUEUE.
 *
 *   node backend/test/contracthunt.test.mjs
 *
 * The watch was built to find a PROJECT that will need a temporary estate, and
 * it is gated on sector and on whether there is anything to build. Both gates
 * are right for that hunt and both are wrong for the other one: a contract
 * already out to tender for welfare, cabins or site establishment is work this
 * company could bid, whoever the buyer is.
 *
 * VICO HOMES IS THE CASE THAT PROVED IT. "Site Cabins and Welfare Services",
 * Wakefield, December 2026. Run through the demand classifier it scores
 * hasWorks TRUE and notOurs FALSE and then dies on sectors: [] — a social
 * landlord is in none of the six, correctly, because there is no transmission
 * project behind it. The gate was right and the notice was still one to read.
 *
 * TWO THINGS THIS FILE EXISTS TO STOP.
 *
 *  1. The flood. The scope patterns are the ONLY thing admitting a notice that
 *     matches no sector, so they carry the whole weight. In the public sector
 *     "accommodation" overwhelmingly means housing, supported living or asylum
 *     placement, and a pattern loose enough to catch a welfare compound will
 *     catch all three unless every one of them is anchored to a site.
 *  2. The second queue. The hunt is a FIELD on the existing row. A reading
 *     list with two queues is a reading list where one of them stops being
 *     read.
 */
import fs from "node:fs";
import path from "node:path";
import { CONTRACT_SCOPE, isContractScope, huntOf, notOurs, hasWorks, classify } from "../lib/signals/parse.js";

const ROOT = path.resolve(import.meta.dirname, "../..");
let pass = 0, fail = 0;
const ok = (c, m, saw) => {
  if (c) { pass++; console.log(`  ✓ ${m}`); }
  else { fail++; console.log(`  ✗ ${m}${saw !== undefined ? `\n      saw: ${String(saw).slice(0, 260)}` : ""}`); }
};

console.log("\n=== the notice that started it, through the real classifier ===\n");
{
  const vico = "Site Cabins and Welfare Services. Vico Homes Ltd is seeking a Supplier to provide site cabin and welfare services at various locations across the Wakefield District and surrounding areas. There may also be requirements of CCTV units where antisocial behaviour has been found on site. Bidders are required to submit a Schedule of Rates for the term of the contract.";
  ok(hasWorks(vico), "it passes the anything-to-build gate — which corrects the first reading of this notice, where the works gate was blamed for losing it");
  ok(!notOurs(vico), "and is not excluded");
  ok(classify(vico).length === 0, "and matches NONE of the six sectors, which is why it was lost", classify(vico));
  ok(isContractScope(vico), "THE SCOPE GATE ADMITS IT — the contract is for exactly what this company sells, and the buyer's sector is beside the point");
  ok(huntOf(vico) === "contract", "and it is classed as a contract, not as demand");
}

console.log("\n=== what the scope gate must admit ===\n");
for (const t of [
  "Site Cabins and Welfare Services",
  "Provision of site welfare units and anti-vandal cabins",
  "Temporary accommodation for construction operatives",
  "Site establishment and compound works",
  "Workforce accommodation for the project",
  "Supply of welfare facilities and site offices",
  "Canteen services for site operatives",
  "Site waste management and skip hire",
  "Site security services",
  "Jackleg and towable welfare hire",
]) ok(isContractScope(t), `"${t}"`);

console.log("\n=== the same words with the site AFTER them ===\n");
//
// Every pattern in CONTRACT_SCOPE put the qualifier first — "site welfare",
// "site cabins". A notice does not have to: "Provision of welfare and cabins
// TO THE CONSTRUCTION SITE", "Accommodation to be provided FOR THE SITE
// WORKFORCE". Both were missed until the whole file was probed for word order
// on 11 December, the same audit that found all ten position rules blind to
// the passive voice.
for (const t of [
  "Provision of welfare and cabins to the construction site",
  "Accommodation to be provided for the site workforce",
  "Catering and mess facilities to be supplied to the compound",
  "Security and waste management for the construction works",
]) ok(isContractScope(t), `"${t}"`);

console.log("\n=== AND WHAT IT MUST NOT, which is the whole risk ===\n");
//
// Each of these is a real public-sector contract shape. None is a construction
// site, and a pattern loose enough to admit a welfare compound admits all of
// them unless the site is required in front of the noun. The WORKS list
// already learned this — bare "accommodation" is how a staff travel contract
// reached the queue as though it were a worker village.
for (const [t, what] of [
  ["Travel and accommodation booking services", "staff travel"],
  ["Hotel accommodation framework agreement", "hotels"],
  ["Student accommodation development", "a housing scheme"],
  ["Temporary accommodation for homeless households", "a Part 7 homelessness duty under the Housing Act 1996"],
  ["Supported accommodation for care leavers", "social care"],
  ["Asylum seeker accommodation and support services", "asylum placement"],
  ["Extra care housing and supported living", "social care"],
  ["Temporary staffing services framework", "agency labour"],
  ["Grounds maintenance and landscaping", "an estates contract"],
  ["Social housing repairs, voids and maintenance", "housing repairs"],
  ["Residential care home catering", "catering with no site"],
  ["Office waste collection and recycling", "waste with no site"],
  // ADDED 11 DECEMBER, when the patterns were widened to allow the site after
  // the noun. A wider gate is a gate that needs more proof it is still shut.
  ["Accommodation for families in housing need", "a housing duty"],
  ["Security services for a shopping centre", "security with no construction"],
  ["Catering for a residential care home", "catering with no site"],
  ["Accommodation and support for rough sleepers", "a homelessness service"],
]) ok(!isContractScope(t) || notOurs(t),
      `"${t}" — ${what}`,
      isContractScope(t) ? "admitted by the scope gate" : undefined);

console.log("\n=== one queue, two classes ===\n");
{
  const src = fs.readFileSync(path.join(ROOT, "backend/lib/signals/index.js"), "utf8");
  ok(/hunt: contractScope \? "contract" : "demand"/.test(src),
     "the hunt is a FIELD on the existing queued row, not a second queue — a reading list with two queues is one where the second stops being read");
  const queues = (src.match(/queue\(\{/g) || []).length;
  ok(queues === 1, `and there is still exactly one queue() call in the sweep`, queues);
  ok(!/signal_watch|new (rule|job|schedule)/i.test(src.split("export async function sweep")[1] || ""),
     "the sweep gained no schedule of its own; it runs where it already ran");
}

console.log("\n=== the carve-out is on both gates, and only the scope opens it ===\n");
{
  const src = fs.readFileSync(path.join(ROOT, "backend/lib/signals/index.js"), "utf8");
  ok(/requireSector && !sectors\.length && !src\.sector && !contractScope/.test(src),
     "a scope match gets past the sector gate");
  ok(/requireWorks && !hasWorks\(text\) && !contractScope/.test(src),
     'and past the works gate, because "site management services" names the scope and says nothing about construction');
  ok(src.indexOf("notOurs(text)") < src.indexOf("const contractScope"),
     "NOT_OURS IS CHECKED FIRST and is never carved out, so the scope gate can readmit nothing that was already refused");
  ok(!/score[^\n]{0,40}contractScope|contractScope[^\n]{0,30}score/.test(src),
     "and a scope match never raises a score: it decides whether a notice is read, not how urgent it is");
}

console.log("\n=== THE FILE THAT SHIPS, WHICH IS NOT THE FILE THAT RUNS ===\n");
//
// A TRAP THIS REPOSITORY ALREADY DOCUMENTS, AND I WALKED INTO IT ANYWAY.
//
// There are two source lists. content/signals/sources.json SHIPS — the
// Dockerfile copies content/ into the image. backend/data/signals-sources.json
// RUNS, and .dockerignore excludes it because on the VPS it lives in a Docker
// volume. sourcesFile() seeds the second from the first ONCE and never again,
// deliberately, so that a list somebody hand-edited on the machine survives a
// deploy.
//
// The consequence is that editing the runtime copy in the repository changes
// NOTHING in production. On 4 December the three portals were enabled there,
// committed, and described as live. They were not: the tracked runtime copy is
// 26 sources where the shipped list is 28, and the shipped list already had
// find-a-tender on. parse.js line 77 opens with "AND THE OTHER HALF OF SEEDED
// ONCE, WHICH IS A TRAP I WALKED INTO MYSELF."
//
// So the shipped list is the authority, and this asserts it rather than
// trusting whoever reads the directory listing next.
{
  const shippedRaw = JSON.parse(fs.readFileSync(path.join(ROOT, "content/signals/sources.json"), "utf8"));
  const shipped = Array.isArray(shippedRaw) ? shippedRaw : shippedRaw.sources;
  const runtimeRaw = JSON.parse(fs.readFileSync(path.join(ROOT, "backend/data/signals-sources.json"), "utf8"));
  const runtime = Array.isArray(runtimeRaw) ? runtimeRaw : runtimeRaw.sources;

  ok(/COPY content \.\/content/.test(fs.readFileSync(path.join(ROOT, "Dockerfile"), "utf8")),
     "content/ is copied into the image, so content/signals/sources.json is what a deploy carries");
  ok(/^backend\/data$/m.test(fs.readFileSync(path.join(ROOT, ".dockerignore"), "utf8")),
     "and backend/data is excluded from it, so the runtime copy reaches production never");

  // THE ASSERTION THAT WOULD HAVE CAUGHT YESTERDAY.
  const onlyInRuntime = runtime
    .filter((r) => r.enabled !== false)
    .map((r) => r.id)
    .filter((id) => {
      const s = shipped.find((x) => x.id === id);
      return !s || s.enabled === false;
    });
  ok(onlyInRuntime.length === 0,
     "NO SOURCE IS ENABLED IN THE TRACKED RUNTIME COPY AND NOT IN THE SHIPPED ONE — that combination means somebody edited the file that runs instead of the file that ships, and the change does nothing on the VPS while reading as done",
     onlyInRuntime);

  // ONE IS ON BECAUSE IT WAS PROVED, AND TWO ARE OFF BECAUSE THEY WERE NOT.
  //
  // find-a-tender answered on 5 December: 100 items parsed, 1 would queue, 65
  // dropped by the gates. Its own entry had warned that the OCDS path, the
  // parameter names and even whether "limit" is called limit were unconfirmed.
  // They are confirmed now.
  //
  // sell2wales and public-contracts-scotland are registered, gated and OFF.
  // Their URLs are landing pages, and sell2wales' own note records that it
  // "parsed to nothing" on 19 October. Enabling a source that cannot parse is
  // how a dead feed becomes indistinguishable from a quiet market, which is
  // the sentence the check tool opens with.
  {
    const fat = shipped.find((x) => x.id === "find-a-tender");
    ok(fat && fat.enabled === true, "find-a-tender is enabled, having actually answered");
    ok(fat && /ocdsReleasePackages/.test(fat.url), "on the OCDS endpoint that was verified, not a landing page");
  }
  for (const id of ["sell2wales", "public-contracts-scotland"]) {
    const e = shipped.find((x) => x.id === id);
    ok(e && e.enabled === false,
       `${id} stays OFF until it has a feed path — it is registered and gated, and its URL is a landing page`);
    ok(e && /NOT ENABLED/.test(e.gating || ""),
       `  with the reason and the next step recorded on the entry, so the flag is not flipped by somebody reading only the id`);
  }
  for (const id of ["find-a-tender", "sell2wales", "public-contracts-scotland"]) {
    const e = shipped.find((x) => x.id === id);
    ok(e && e.requireSector === true && e.requireWorks === true,
       `${id} carries both gates — a notice portal without a sector filter is not a source, it is a flood: the first live run read 100 and would have queued 70, among them pricing agreements for cough assist therapy devices`,
       e && `requireSector=${e.requireSector} requireWorks=${e.requireWorks}`);
  }
}

console.log("\n=== the portals are on, and gated, which is not the same thing ===\n");
{
  const raw = JSON.parse(fs.readFileSync(path.join(ROOT, "content/signals/sources.json"), "utf8"));
  const list = Array.isArray(raw) ? raw : raw.sources;
  const enabled = list.filter((x) => x.enabled !== false);
  ok(enabled.length <= 20, `${enabled.length} of ${list.length} sources enabled — the rest stay off deliberately`, enabled.length);
  ok(list.every((x) => !(x.permittedUses || []).length || !x.permittedUses.includes("decision")),
     "AND EVERY SOURCE IS STILL CONTEXT-ONLY. Enabling a feed does not promote it: nothing these portals publish can corroborate or release an action until a licence is read and the four fields are recorded");
}

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
