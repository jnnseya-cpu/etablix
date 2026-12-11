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
 * The last is handled by effectiveStage(). These are the other three, plus the
 * equipment orders that measuring them revealed.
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
  UK_MARKERS, OVERSEAS,
} from "../lib/signals/parse.js";

const ROOT = path.resolve(import.meta.dirname, "../..");
let pass = 0, fail = 0;
const ok = (c, m, saw) => {
  if (c) { pass++; console.log(`  ✓ ${m}`); }
  else { fail++; console.log(`  ✗ ${m}${saw !== undefined ? `\n      saw: ${String(saw).slice(0, 300)}` : ""}`); }
};

const rows = JSON.parse(fs.readFileSync(path.join(ROOT, "backend/test/fixtures-opps-audit.json"), "utf8"));
const text = (r) => [r.title, r.buyer, r.winner].filter(Boolean).join(" ");
const refused = (t) => isOverseas(t) || isCorporateNews(t) || isNoSiteService(t) || isEquipmentOrder(t);

console.log("\n=== measured against the 300 rows a person actually audited ===\n");
{
  ok(rows.length === 300, `${rows.length} audited rows in the fixture`, rows.length);

  const useless = rows.filter((r) => /^USELESS/.test(r.verdict));
  const useful = rows.filter((r) => /^(USE\b|WATCH\b|LTC\b)/.test(r.verdict));
  ok(useless.length > 150, `${useless.length} marked useless`, useless.length);
  ok(useful.length > 20, `${useful.length} marked USE, WATCH or LTC`, useful.length);

  const caught = useless.filter((r) => refused(text(r))).length;
  const share = Math.round((caught / useless.length) * 100);
  ok(share >= 60,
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

console.log("\n=== what is deliberately NOT filtered ===\n");
{
  // Seven of the seventeen "no physical works" rows are physical works —
  // a grandstand roof, a cliff stabilisation. The audit's verdict on them is
  // that they are too small to carry a compound worth specifying, and that is
  // a judgement about size, not a shape a pattern can read.
  ok(!isNoSiteService("Roof Replacement to Existing Grandstand Including Removal"),
     "a grandstand roof is NOT filtered — it is physical work, and 'too small to carry a compound' is a judgement about size that a regex would get wrong in both directions");
  ok(!isNoSiteService("East Cliff Stabilisation Works"),
     "nor is a cliff stabilisation");
  ok(isNoSiteService("GWR Property Construction Consultancy Framework"),
     "while a consultancy framework is, because that shape IS readable");
  ok(isNoSiteService("QQ26074 - 2 Person Highway Maintenance Team"),
     "and so is the supply of a two-person team");
}

console.log("\n=== the sweep applies them, and counts what it dropped ===\n");
{
  const src = fs.readFileSync(path.join(ROOT, "backend/lib/signals/index.js"), "utf8");
  for (const [fn, counter] of [
    ["isOverseas", "overseas"],
    ["isCorporateNews", "corporateNews"],
    ["isEquipmentOrder", "equipmentOrder"],
    ["isNoSiteService", "noSiteService"],
  ]) {
    const line = src.split("\n").find((l) => l.includes(`if (${fn}(text))`));
    ok(Boolean(line) && line.includes(`out.${counter}`),
       `${fn} refuses at queue time and increments out.${counter}, so a sweep says what it dropped rather than quietly shrinking`);
  }
  ok(src.indexOf("notOurs(text)") < src.indexOf("isOverseas(text)"),
     "NOT_OURS still runs first and is unchanged");
}

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
