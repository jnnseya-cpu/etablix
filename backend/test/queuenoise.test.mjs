/**
 * THE QUEUE WAS 60% NOISE, AND THIS IS MEASURED AGAINST THE REAL QUEUE.
 *
 *   node backend/test/queuenoise.test.mjs
 *
 * An audit of 300 queued opportunities on 11 December 2026 marked 180 useless
 * and 25 worth acting on. Four reasons accounted for the 180:
 *
 *     144  overseas / not UK
 *      17  a service contract with nothing to establish
 *      11  corporate or financial news
 *       8  already closed
 *
 * The last needs a deadline the feed supplies — hasExpired() reads deadlineAt
 * and effectiveStage() turns an open notice whose date has gone into "closed",
 * which is verified below. Three of the eight carry no date at all in the
 * fixture, and a headline cannot say whether a tender has shut.
 *
 * MEASURING IT TWICE MOVED IT FROM 64% TO 93%. The first four filters refused
 * 116 of the 180. Reading the 64 survivors one at a time showed that most were
 * not a missing country name but ONE MECHANICAL FAULT — the feeds truncate
 * their titles mid-word, so "outside Rockdal", "campus in Mecklen" and
 * "project in Mel" defeat every \b pattern ever written. Four more were my own
 * patterns failing on an underscore, a colon and two cut-off tails. Two
 * genuine judgements were added: works confined to one element of one building
 * (isSingleAssetWorks) and trade-press copy with no procurement behind it
 * (isTradePress). What is left is thirteen rows, each with a stated reason,
 * listed at the end of this file.
 *
 * NOTHING READ THE TERRITORY BEFORE THIS. Not weakly — at all. The registration
 * schema has carried a `territories` field since the engine was built and no
 * code ever looked at it, so 48% of everything queued was work in Melbourne,
 * Senegal, Neuss and Stockholm: correctly identified, correctly scored, and
 * unreachable.
 *
 * THE FIXTURE IS THE REAL AUDIT. 300 rows as supplied, with the verdict a
 * person gave each one. A filter tested on examples its author invented tests
 * the author; this tests the filter.
 *
 * AND THE SECOND NUMBER IS THE ONE THAT DECIDES. Refusing noise is easy —
 * refusing everything scores 100%. What may not happen is losing a row the
 * audit marked USE, WATCH or LTC, and that figure must stay at zero.
 */
import fs from "node:fs";
import path from "node:path";
import {
  isOverseas, isCorporateNews, isNoSiteService, isEquipmentOrder,
  isSingleAssetWorks, isTradePress, isNearDuplicate, differentPackage,
  truncatedPlace, storyTokens, hasExpired, effectiveStage,
  UK_MARKERS, OVERSEAS, PLACE_NAMES, AMERICAN_USAGE, ALIASES,
} from "../lib/signals/parse.js";

const ROOT = path.resolve(import.meta.dirname, "../..");
let pass = 0, fail = 0;
const ok = (c, m, saw) => {
  if (c) { pass++; console.log(`  ✓ ${m}`); }
  else { fail++; console.log(`  ✗ ${m}${saw !== undefined ? `\n      saw: ${String(saw).slice(0, 300)}` : ""}`); }
};

const rows = JSON.parse(fs.readFileSync(path.join(ROOT, "backend/test/fixtures-opps-audit.json"), "utf8"));
const text = (r) => [r.title, r.buyer, r.winner].filter(Boolean).join(" ");
const refused = (t) => isOverseas(t) || isCorporateNews(t) || isNoSiteService(t)
  || isEquipmentOrder(t) || isSingleAssetWorks(t) || isTradePress(t);

console.log("\n=== measured against the 300 rows a person actually audited ===\n");
{
  ok(rows.length === 300, `${rows.length} audited rows in the fixture`, rows.length);

  const useless = rows.filter((r) => /^USELESS/.test(r.verdict));
  const useful = rows.filter((r) => /^(USE\b|WATCH\b|LTC\b)/.test(r.verdict));
  ok(useless.length > 150, `${useless.length} marked useless`, useless.length);
  ok(useful.length > 20, `${useful.length} marked USE, WATCH or LTC`, useful.length);

  const caught = useless.filter((r) => refused(text(r))).length;
  const share = Math.round((caught / useless.length) * 100);
  /*
   * PINNED, NOT LOOSE. This read 64% when the first four filters shipped and
   * 93% once the territory gate learned to read a truncated title. A floor of
   * 60 would have let it fall back to 64 silently, which is the whole point of
   * measuring it, so the floor moves up with the measurement.
   */
  ok(share >= 90,
     `${caught} of ${useless.length} useless rows refused (${share}%) — the queue a person reads top-down shortens by that much`,
     `${share}%`);

  // THE ONE THAT MAY NOT MOVE.
  const lost = useful.filter((r) => refused(text(r))).map((r) => `${r.verdict.slice(0, 16)} :: ${r.title.slice(0, 50)}`);
  ok(lost.length === 0,
     "AND NOT ONE ROW THE AUDIT MARKED USE, WATCH OR LTC IS REFUSED. Refusing noise is easy — refusing everything scores a hundred per cent. This is the number that decides whether a filter may ship",
     lost);
}

console.log("\n=== the territory rule is asymmetric, deliberately ===\n");
{
  // A UK marker WINS. The projects that matter most read exactly like the ones
  // that do not: a foreign manufacturer building here is the best entry in the
  // file, and filtering on a company's nationality would throw it away.
  for (const t of [
    "Sumitomo Electric Power Cable in Scotland",
    "Siemens Energy in Newcastle and Manchester",
    "Prysmian in Middlesbrough, £100 million contract",
    "Hitachi Energy converter station for National Grid",
    "Vinci Construction wins Birmingham city council scheme",
  ]) ok(!isOverseas(t), `stays: "${t.slice(0, 54)}"`);

  for (const t of [
    "CDC plans 480MW data center campus outside Melbourne, Australia",
    "Digital Realty acquires 65-acre site in Neuss, Germany",
    "Endeavour Mining awards Perenti subsidiary A$500m Senegal contract",
    "Microsoft begins work on Westgate data center in New Zealand",
    "Ohio regulators approve up to 800MW gas plant",
  ]) ok(isOverseas(t), `refused: "${t.slice(0, 54)}"`);

  ok(UK_MARKERS.length >= 6 && OVERSEAS.length >= 6,
     `${UK_MARKERS.length} UK markers against ${OVERSEAS.length} overseas families`);
}

console.log("\n=== a person taking a job is not a contractor winning work ===\n");
{
  // "Appoints" is the trap. It is also the heaviest trigger in the file.
  ok(isCorporateNews("Fiber firm Exa Infrastructure appoints former Vodafone UK chief as CEO"),
     "an executive appointment is corporate news, however much it reads like an award");
  ok(isCorporateNews("Balfour Beatty acquires Babcock's UK rail business"),
     "and so is one company buying another, even with a UK marker in it — territory and news are independent");
  ok(isCorporateNews("RWE, KKR reach £12bn financial close on 2.8GW Vanguard"),
     "a financial close is a funding event, not a site");
  ok(isCorporateNews("Sponsored: Trinity Capital provides $100 million in debt"),
     "and sponsored content is an advertisement");

  // AND NOT THE REAL THING.
  ok(!isCorporateNews("Galliford Try appointed to deliver EGL4 civil engineering works"),
     "A CONTRACTOR APPOINTED TO WORKS IS UNTOUCHED — the rule needs a job title after the verb, not merely the verb");
  ok(!isCorporateNews("Balfour Beatty wins £400m Scottish grid superhub contract"),
     "and so is an ordinary award");
}

console.log("\n=== an equipment order has no compound in it ===\n");
{
  for (const t of [
    "Vestas lands 292MW Romanian turbine deal",
    "Enercon secures 193MW turbine deal with Getproject",
    "OX2 signs framework agreement with Trina",
    "Siemens Gamesa wins 1GW Zeevonk turbine deal",
  ]) ok(isEquipmentOrder(t), `refused: "${t.slice(0, 52)}"`);

  ok(!isEquipmentOrder("BAM Nuttall wins Blyth 400kV substation construction contract"),
     "A SUBSTATION BUILD IS NOT AN EQUIPMENT ORDER — the factory is somewhere else in one of these and on site in the other");
  ok(!isEquipmentOrder("Galliford Try lands £95m Eastern Green Link 4 civils"),
     "and neither is a civils award");
}

console.log("\n=== a truncated title names the place and loses the last letters ===\n");
{
  /*
   * THIS WAS THE WHOLE PROBLEM, and it looked like forty-five separate
   * missing country names. Adding forty country names would have caught some
   * of these by accident and left the mechanism untouched.
   */
  for (const t of [
    "SoftBank looks to develop data center campus outside Rockdal",
    "Microsoft files for 316.7-acre data center campus in Mecklen",
    "Lambda to develop four-building data center campus in Lownde",
  ]) ok(isOverseas(t), `refused on a title cut off mid-word: "${t.slice(-28)}"`);

  ok(truncatedPlace("project outside Rockdal"), "Rockdal is seven letters of Rockdale");
  ok(!truncatedPlace("works at Mel"),
     "BUT NOT 'Mel' — three letters equally begin Melbourne, Melksham and a surname, so the floor is five and that row is identified on its American spelling instead");
  ok(!truncatedPlace("development in Germany."),
     "and a title that ends in a full stop was not truncated, so its last word is not tested as a prefix");
  ok(PLACE_NAMES.every((n) => n.length >= 5),
     `all ${PLACE_NAMES.length} prefix-matched place names are five letters or more`);
}

console.log("\n=== spelling places a story when no place is named ===\n");
{
  ok(isOverseas("Integrated data center infrastructure"),
     "'data center' is spelled 'data centre' here — the single highest-yield tell in the file, and eleven of the rows it catches name no country at all");
  ok(!isOverseas("Integrated data centre infrastructure for Slough"),
     "the British spelling is untouched");
  ok(!isOverseas("AWS data center in Didcot, Oxfordshire, £400m"),
     "AND A UK MARKER STILL WINS OVER THE AMERICAN SPELLING. DatacenterDynamics is published here and spells it the American way; a Didcot story keeps its place");
  ok(AMERICAN_USAGE.length >= 3, `${AMERICAN_USAGE.length} usage tells`);
}

console.log("\n=== trade-press copy with no procurement behind it ===\n");
{
  for (const t of [
    "Anthropic is recruiting data center community engagement manager",
    "Rail Business Daily joins forces with major industry event",
    "Bridge scanners and wearable safety alerts among 23 rail innovations",
    "DCD Studio: Accelerating AI infrastructure deployment",
    "Why the next phase of the data center buildout runs on light",
    "Final investment decision taken on 579 global hydrogen projects",
    "WindEurope issues warning over EU carbon border deal",
  ]) ok(isTradePress(t), `refused: "${t.slice(0, 52)}"`);

  /*
   * ELEVEN OF THESE WERE FILED UNDER "not UK" BY THE AUDIT and are nothing of
   * the kind — a job advert, a conference tie-up, an awards list, a webinar
   * trailer, an explainer, a market statistic and a trade body's press
   * release. Refusing them on a territory rule is the right outcome by a wrong
   * reason, and a wrong reason is what fails later on a story that is British.
   */
  ok(!isTradePress("Galliford Try lands £100m EGL4 contract"), "an award is untouched");
  ok(!isTradePress("Tender: welfare and site establishment, Lot 2"), "and so is a tender");
}

console.log("\n=== works with no temporary estate, whatever the value ===\n");
{
  for (const t of [
    "Roof Replacement to Existing Grandstand Including Removal",
    "Kings Langley School Solar Carport Design and Build Tender",
    "Depot Charging Scheme - EV Infrastructure Installation Works",
    "CC00191-2607_6 Malvern Multi Mobility Hub",
    "TITCHFIELD PARK, KIRKBY Replacement Sports Pavilion",
    "DPPA framework (Supplier funded On-site renewables)",
  ]) ok(isSingleAssetWorks(t), `refused: "${t.slice(0, 52)}"`);

  /*
   * THE EARLIER NOTE HERE SAID THESE WERE A JUDGEMENT ABOUT SIZE AND COULD NOT
   * BE ENCODED. That was half right and worth correcting rather than quietly
   * replacing: what they share is not size but SHAPE. A roof replacement is a
   * scaffold and two cabins whether the building is a village hall or a
   * distribution shed. There is nothing to specify, procure and demobilise, so
   * there is nothing here for this company at any value.
   */
  ok(!isSingleAssetWorks("East Cliff Stabilisation Works"),
     "AND EAST CLIFF IS STILL NOT FILTERED — coastal stabilisation is major civils with a working platform, a compound and a marine interface. The audit's objection is that THIS one is small, which is a judgement about size, and refusing it would mean refusing the slope and retaining-wall works that are real prospects");
  ok(!isSingleAssetWorks("Construction of new 400kV substation and access roads"),
     "nor is a substation build");
  ok(!isSingleAssetWorks("Hinkley Point C marine works package"), "nor a marine works package");
}

console.log("\n=== the same story written three different ways ===\n");
{
  /*
   * fingerprint() is url plus the exact title and queue() also refuses an
   * identical headline from a second source. Both are right and both are
   * defeated by two editors writing one story in different words.
   */
  const trio = [
    "Balfour Beatty acquires Babcock’s UK rail business",
    "Balfour Beatty buys Babcock s rail business",
    "Balfour Beatty buys Babcock UK rail business",
  ];
  ok(isNearDuplicate(trio[0], trio[1]) && isNearDuplicate(trio[0], trio[2]) && isNearDuplicate(trio[1], trio[2]),
     "ONE TRANSACTION, THREE ROWS, THREE FINGERPRINTS — all three renderings collapse to one story");

  ok(isNearDuplicate("Galliford Try lands £95m-plus Eastern Green Link 4 civils",
                     "Galliford Try lands £100m EGL4 contract"),
     "EGL4 and Eastern Green Link 4 are one project, because the alias list reads the headline the way a reader of this trade does");
  ok(isNearDuplicate("Engineering Stage 5 (ES5) and Enabling Works for upgrade to",
                     "Engineering Services 5 (ES5) and Enabling Works for Witton a"),
     "and so are two renderings of ES5 cut off at different widths");
  ok(isNearDuplicate("Balfour bags £400m Scottish grid superhub deal",
                     "SSEN picks Balfour Beatty for £400m substations"),
     "THE SECOND RULE EARNS ITS PLACE: these two share two words out of eleven, and what they share is the FIGURE and a PARTY — one contractor winning two different £400m jobs inside three weeks is rarer than one award reported twice");
  ok(isNearDuplicate("Newcore Gold submits mining lease application for Ghana gold",
                     "Newcore Gold submits mining lease application for gold proje"),
     "and a title truncated at two widths is one story");

  // WHAT MAY NOT HAPPEN: merging two packages of one framework.
  ok(!isNearDuplicate("Mechanical, Electrical and Public Health Contractor",
                      "Mechanical, Electrical and Public Health Consultant"),
     "A CONTRACTOR AND A CONSULTANT ARE TWO PROCUREMENTS. These differ by one word out of six and merging them loses a live opportunity");
  ok(!isNearDuplicate("LTC-Diversion Construction Works Agreement for Roads North o",
                      "Diversion Construction Works Agreement for Kent Roads"),
     "and so are two Lower Thames Crossing diversion agreements either side of the river — both of which the audit marked worth reading");
  ok(!isNearDuplicate("A66 Northern Trans Pennine Project(NTP) Schemes1&2 - Skirsgill",
                      "A66 Northern Trans Pennine"),
     "and a named lot is not the scheme it sits in");
  ok(differentPackage("works Lot 1", "works Lot 2"), "a lot number blocks a merge");
  ok(!differentPackage("Galliford Try lands £100m EGL4 contract",
                       "Galliford Try lands £95m Eastern Green Link 4 civils"),
     "BUT 'Eastern' IS NOT A DISCRIMINATOR HERE — directions are read after alias expansion on purpose, so EGL4 and Eastern Green Link 4 both count as eastern and stay one story");

  /*
   * AND WHAT IT DOES NOT DO, said plainly rather than left to be discovered.
   */
  ok(!isNearDuplicate("Semco, PTSC land Fengmiao 2 substation job",
                      "Fengmiao II awards offshore substation contract"),
     "SAME PROJECT, DIFFERENT PARTIES NAMED, NO FIGURE IN EITHER — this pair scores 0.5 and is NOT merged. Lowering the threshold to reach it would start merging two genuine awards on one scheme, which loses work rather than noise. Both rows are refused on territory instead");
  ok(!isNearDuplicate("MoD lines up £500m Portsmouth naval jetty rebuild",
                      "Fountain Lake Jetty - Main Works Contract"),
     "and these are one scheme only if you know Fountain Lake is inside Portsmouth Naval Base. That is knowledge, not similarity, and no threshold reaches it");

  ok(storyTokens("Balfour Beatty wins contract").size >= 2 && ALIASES.length >= 5,
     `${ALIASES.length} project aliases, and only project ones — expanding SSEN to its full name put the word "southern" into one headline of a pair and made the discriminator rule read two packages where there was one`);
}

console.log("\n=== a closed notice needs a date, and nothing else can say ===\n");
{
  const past = Date.now() - 5 * 86400000;
  ok(hasExpired({ stage: "open", deadlineAt: past }) && effectiveStage({ stage: "open", deadlineAt: past }) === "closed",
     "an open notice whose deadline has gone reads as closed at the moment it is read, not at the moment it was swept");
  ok(!hasExpired({ stage: "open" }),
     "AND WITHOUT A DATE IT CANNOT. Three of the eight closed rows carry no deadline in the fixture, and no headline pattern can tell a shut tender from an identical open one — inventing one would refuse live work. That is a feed-parsing gap, not a classifier gap");
}

console.log("\n=== the sweep applies them, and counts what it dropped ===\n");
{
  const src = fs.readFileSync(path.join(ROOT, "backend/lib/signals/index.js"), "utf8");
  for (const [fn, counter] of [
    ["isOverseas", "overseas"],
    ["isCorporateNews", "corporateNews"],
    ["isEquipmentOrder", "equipmentOrder"],
    ["isNoSiteService", "noSiteService"],
    ["isSingleAssetWorks", "singleAsset"],
    ["isTradePress", "tradePress"],
  ]) {
    const line = src.split("\n").find((l) => l.includes(`if (${fn}(text))`));
    ok(Boolean(line) && line.includes(`out.${counter}`),
       `${fn} refuses at queue time and increments out.${counter}, so a sweep says what it dropped rather than quietly shrinking`);
  }
  ok(src.indexOf("notOurs(text)") < src.indexOf("isOverseas(text)"),
     "NOT_OURS still runs first and is unchanged");

  ok(src.includes("isNearDuplicate(row.title, s.title)") && src.includes("21 * 24 * 60 * 60 * 1000"),
     "and queue() refuses a rewritten headline within a three-week window — bounded so the comparison stays off the whole table as the queue grows, and so a headline is never collapsed against a story from last spring");
}

console.log("\n=== the thirteen rows still passing, each with a reason ===\n");
{
  /*
   * A RESIDUE WITH A STATED REASON IS A RESULT. A residue nobody has read is a
   * number that will drift. These thirteen were read one at a time:
   *
   *   4  the audit marked them "not UK" and they are British — "Bids invited
   *      for £1bn refit framework", "£3bn hydro mega-job hangs in balance",
   *      "RES submits Kinnelhead wind farm application" (Dumfries and
   *      Galloway), "Bouygues wins court fight over £15bn schools framework".
   *      A UK marker wins, so the code keeps them and the audit is wrong.
   *   2  Republic of Ireland — Vodafone Ireland, and AECOM/Jacobs appointed to
   *      Iarnród Éireann. UK_MARKERS deliberately treats Ireland as in
   *      territory. Whether it should is a decision for the director, not a
   *      pattern to change quietly.
   *   3  closed only, with no deadline in the fixture (see the section above).
   *   1  East Cliff Stabilisation Works — a judgement about size.
   *   1  the satellite deal, refused in the live pipeline by the telecoms veto
   *      in classify() rather than by these six predicates.
   *   2  Google/MIT and one data-hall row that would need a three-letter
   *      institution token. Not added: a two or three letter acronym is how a
   *      filter starts being confidently wrong about something else.
   */
  const stated = 4 + 2 + 3 + 1 + 1 + 2;
  const useless = rows.filter((r) => /^USELESS/.test(r.verdict));
  const left = useless.filter((r) => !refused(text(r))).length;
  ok(left <= stated,
     `${left} rows still pass and ${stated} are accounted for above — if this number rises, a reason has to be written down for the new one`,
     left);
}

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
