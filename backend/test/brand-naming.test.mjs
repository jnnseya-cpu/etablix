/**
 * THE STRAPLINE SAYS "BRAND", NEVER "COMPANY", AND NEVER IN A NEW WORD ORDER.
 *
 *   node backend/test/brand-naming.test.mjs
 *
 * Two lockups arrived on 25 November 2026 and they differed from each other by
 * one letter — "a Nseya Groupe Construction company" and "a Nseya Group
 * Construction company". Neither matched the form on 54 files, both reversed
 * the word order of the registered office at Groupe Nseya House, and both
 * asserted a parent.
 *
 * THE PARENT IS THE PART THAT MATTERS. There is one legal entity, JNN GLOBAL
 * LTD, company 15405437. No group, no holding company, no subsidiary. "a X
 * company" tells a procurement officer to go and find X at Companies House,
 * and this business already knows what happens when a name does not resolve
 * there: that is where a serious reader stops. ETABLIX is a trading name, so
 * "brand" is true and "company" is not.
 *
 * WHY A TEST AND NOT A NOTE. A strapline arrives as a picture. It gets typed
 * into a footer, a letterhead, an email signature and a PDF by whoever is
 * building that thing, months apart, each copying the last. By then nobody
 * remembers it was a question. This fails the build on the first paste.
 *
 * IT READS THE PUBLISHED SURFACES AND THE OUTBOUND DOCUMENTS. `brand/` holds
 * the superseded artwork and the brief that quotes the wrong forms in order to
 * correct them, and CLAUDE.md records the rule by stating what it forbids —
 * those three are named, with the reason, rather than excluded by a pattern
 * that would also hide a real mistake.
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");

let pass = 0, fail = 0;
const ok = (c, m, saw) => {
  if (c) { pass++; console.log(`  ✓ ${m}`); }
  else { fail++; console.log(`  ✗ ${m}${saw !== undefined ? `\n      saw: ${String(saw).slice(0, 300)}` : ""}`); }
};

/** Files that quote the wrong forms in order to correct them. */
const EXPLAINS_THE_ERROR = {
  "brand/README.md": "records what was supplied and why neither file is approved",
  "brand/STRAPLINE-CORRECTION.md": "the brief to the designer; it must quote the line it is correcting",
  "CLAUDE.md": "states the rule by naming the forms it forbids",
};

const walk = (dir, out = []) => {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (/\.(html|md|js|mjs|json|txt|cjs)$/.test(e.name)) out.push(full);
  }
  return out;
};

const files = [
  ...walk(path.join(ROOT, "frontend/public")),
  ...walk(path.join(ROOT, "business")),
  ...walk(path.join(ROOT, "brand")),
  // THE EMAIL TEMPLATES, WHICH WERE THE BLIND SPOT.
  //
  // This list read the website and the business documents. It did not read
  // backend/, so when the endorsement form was taken off 45 published pages on
  // 25 November, every outbound email kept it: the banner on all of them said
  // "PART OF GROUPE NSEYA" and the signature block named no legal entity and
  // no company number.
  //
  // On 27 November a supplier replied to an approval email describing ETABLIX
  // as "part of Groupe Nseya". They had not guessed it. They copied our header.
  // A guard that reads the pages nobody receives and not the email everybody
  // receives is a guard that reports success while the error goes out the door.
  path.join(ROOT, "backend/lib/comms.js"),
  path.join(ROOT, "backend/lib/catalog.js"),
  // AND shared/, WHICH IS THE WORST PLACE TO HAVE MISSED.
  //
  // On 27 November this list gained the email templates, because a supplier
  // had copied "part of Groupe Nseya" out of our own banner. It still did not
  // read shared/constants.js, where COMPANY.group said "A Groupe Nseya
  // company" until 1 December — the endorsement form, in the one file served
  // to the browser AND imported by ai.js and comms.js. Nothing rendered it, so
  // it was a loaded gun rather than a live error, and a loaded gun is what
  // this guard is for.
  ...walk(path.join(ROOT, "shared"), []),
  path.join(ROOT, "CLAUDE.md"),
  path.join(ROOT, "README.md"),
].filter((f) => fs.existsSync(f));

const rel = (f) => path.relative(ROOT, f);
const text = (f) => fs.readFileSync(f, "utf8");

/**
 * WHAT A READER ACTUALLY RECEIVES, which in a source file is not the comments.
 *
 * THIS IS THE THIRD TIME IN A WEEK a guard has failed on its own explanation.
 * deploy.test demanded --pull on a `docker build` written inside a comment.
 * The banner assertion below failed on the comment describing why the banner
 * changed. And this scan then failed on the comment in shared/constants.js
 * recording that COMPANY.group used to say the forbidden form.
 *
 * Each time the workaround was local. The cause is general: these rules are
 * about what reaches a customer, and a comment in a .js file reaches nobody.
 * A guard that fails on the prose explaining it is a guard somebody deletes
 * rather than fixes, and it had earned three patches instead of one.
 *
 * Comments are stripped from SOURCE only. A .md or .html file is prose a
 * reader sees, "//" appears inside every URL in one, and those files keep the
 * named-exemption list above — which is the right instrument for a document
 * that must quote an error in order to correct it.
 */
const SOURCE = /\.(js|mjs|cjs)$/;
const readable = (f) => {
  const raw = text(f);
  if (!SOURCE.test(f)) return raw;
  return raw
    .replace(/\/\*[\s\S]*?\*\//g, " ")   // block comments
    .replace(/^[ \t]*\/\/.*$/gm, " ");      // whole-line line comments
};

console.log(`\n=== the endorsement form appears nowhere that a reader sees ===\n`);
ok(files.length > 50, `${files.length} published pages and outbound documents read`, files.length);

{
  // "a <anything Nseya> company" — the structure, in any word order or spelling.
  const PARENT = /a\s+(?:the\s+)?(?:Groupe|Group)?\s*Nseya\s*(?:Groupe|Group)?[^.<\n]{0,40}?\bcompany\b/i;
  const offenders = files
    .filter((f) => PARENT.test(readable(f)))
    .map(rel)
    .filter((f) => !(f in EXPLAINS_THE_ERROR));
  ok(offenders.length === 0,
     'NO PAGE OR DOCUMENT SAYS "a … company" — it asserts a parent entity, and there is one legal entity with no group above it. A reader sent to Companies House for an endorser who is not there is a reader who stops',
     offenders);
}
{
  // The reversed order, which is how a fourth and fifth name appeared.
  const REVERSED = /Nseya\s+Groupe?\b/i;
  const offenders = files
    .filter((f) => REVERSED.test(readable(f)))
    .map(rel)
    .filter((f) => !(f in EXPLAINS_THE_ERROR));
  ok(offenders.length === 0,
     'AND NONE REVERSES THE WORD ORDER — it is "Groupe Nseya", matching the registered office at Groupe Nseya House. Two lockups arrived one letter apart, which is how fast a name varies once it is allowed to',
     offenders);
}

console.log("\n=== the files that quote the error are named, with the reason ===\n");
{
  const quoting = files.filter((f) => /Nseya\s+Groupe?\b|a\s+Nseya[^.<\n]{0,40}company/i.test(readable(f))).map(rel);
  const unnamed = quoting.filter((f) => !(f in EXPLAINS_THE_ERROR));
  ok(unnamed.length === 0, "nothing quotes a forbidden form without being on the list", unnamed);
  for (const [f, why] of Object.entries(EXPLAINS_THE_ERROR)) {
    ok(fs.existsSync(path.join(ROOT, f)), `${f} — ${why}`);
  }
  const stale = Object.keys(EXPLAINS_THE_ERROR).filter((f) => !quoting.includes(f));
  ok(stale.length === 0,
     "and every name on the list still quotes one, so the list does not outlive what it excuses",
     stale);
}

console.log("\n=== the correct form is still on the site, not merely un-forbidden ===\n");
{
  const site = walk(path.join(ROOT, "frontend/public")).filter((f) => f.endsWith(".html"));
  // The strapline is now a link, so the words are split by markup. Read what a
  // reader reads: strip tags and entities, then look for the sentence.
  const reads = (f) => text(f)
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;|&#8599;/g, " ")
    .replace(/\s+/g, " ");
  const carrying = site.filter((f) => /[Aa] Groupe Nseya brand/.test(reads(f)));
  ok(carrying.length >= 10,
     `${carrying.length} public pages read "a Groupe Nseya brand" — a rule that only forbids things lets the right answer disappear without anything failing`,
     carrying.length);
  const footer = path.join(ROOT, "frontend/public/index.html");
  ok(/Groupe Nseya are trading names of JNN GLOBAL LTD/.test(text(footer)),
     "and the footer still resolves the brand to the registered company");

  /*
   * THE COPYRIGHT YEAR, WHICH ROTS SILENTLY AND TELLS A READER THE SITE IS
   * ABANDONED.
   *
   * It read "© 2026" on twenty surfaces on 28 December 2026 — four days from
   * being visibly stale on every page of the site, with nothing in the build
   * that would have noticed. A procurement officer who opens a supplier's
   * website in February and reads last year's copyright draws a conclusion
   * about the whole business, and it is not a conclusion about typography.
   *
   * Nineteen of those surfaces are hand-maintained HTML and one is generated
   * by build-blog.mjs, so there is no single place a date could be stamped
   * without a rewrite nobody needs. The cheap answer is to make the rot fail
   * the build instead: the footer must reach the current year, and on
   * 1 January it starts failing until somebody updates it. That is the whole
   * mechanism — a number nothing compares against the clock is a number that
   * goes wrong and does not know it.
   *
   * The year comes from the system clock deliberately. Pinning it would make
   * this assertion a copy of the thing it is checking.
   */
  const thisYear = new Date().getFullYear();
  const stale = site.filter((f) => {
    const m = reads(f).match(/©\s*(\d{4})(?:\s*[–-]\s*(\d{4}))?/);
    return m && Number(m[2] || m[1]) < thisYear;
  });
  ok(stale.length === 0,
     `every copyright line reaches ${thisYear} — a footer a year behind is the cheapest possible signal that nobody is home`,
     stale.map((f) => path.relative(ROOT, f)).join(", ") || "none");
}

console.log("\n=== and the strapline takes the reader to the group, on every page that carries it ===\n");
{
  // A strapline naming a group that a reader cannot reach is the Companies
  // House failure in a second form: the name is there and resolves to nothing.
  const GROUP_URL = "https://www.nseyagroup.com";
  const site = walk(path.join(ROOT, "frontend/public")).filter((f) => f.endsWith(".html"));
  const reads = (f) => text(f).replace(/<[^>]*>/g, "").replace(/&nbsp;|&#8599;/g, " ").replace(/\s+/g, " ");
  const carrying = site.filter((f) => /[Aa] Groupe Nseya brand/.test(reads(f)));
  const unlinked = carrying.filter((f) => !text(f).includes(GROUP_URL)).map(rel);
  ok(unlinked.length === 0,
     `every one of the ${carrying.length} pages carrying the strapline links the words "Groupe Nseya" to ${GROUP_URL}`,
     unlinked);

  // The link is on the strapline words themselves, not somewhere else on the page.
  const ANCHOR = new RegExp(`<a href="${GROUP_URL.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[^>]*>\\s*Groupe Nseya`);
  const misplaced = carrying.filter((f) => !ANCHOR.test(text(f))).map(rel);
  ok(misplaced.length === 0,
     "and the anchor wraps the words Groupe Nseya, so the reader clicks the name rather than hunting for it",
     misplaced);

  // New tab, and no referrer leak — the same treatment CONSTRUX and VERYX get.
  const sloppy = carrying.filter((f) => {
    const m = text(f).match(new RegExp(`<a href="${GROUP_URL.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[^>]*>`, "g")) || [];
    return m.some((tag) => !/target="_blank"/.test(tag) || !/rel="noopener"/.test(tag));
  }).map(rel);
  ok(sloppy.length === 0,
     'each link opens in a new tab with rel="noopener" — the site does not throw its own reader out to another domain',
     sloppy);

  // A page title cannot hold markup. The three title fields stay plain text.
  const about = text(path.join(ROOT, "frontend/public/about.html"));
  const titles = about.match(/<title>[^<]*<\/title>|<meta (?:property="og:title"|name="twitter:title") content="[^"]*">/g) || [];
  ok(titles.length === 3 && titles.every((t) => !t.includes("<a href")),
     "and the three title fields on about.html stay plain text — a link in a <title> is markup in a search result",
     titles.length);
}

console.log("\n=== the canonical company object carries the strapline, not the endorsement ===\n");
{
  // COMPANY is the one definition of the company that both sides import. If
  // the strapline is wrong here it is wrong everywhere that ever asks for it,
  // and four backend modules ask.
  const { COMPANY } = await import("../../shared/constants.js");
  ok(COMPANY.group === "a Groupe Nseya brand",
     'COMPANY.group is "a Groupe Nseya brand" — the approved strapline, lower-case article, the word "brand" and not "company"',
     COMPANY.group);
  ok(!/\bcompany\b/i.test(COMPANY.group),
     "and it does not contain the word company in any form, because that asserts a parent entity above a single registered company");
  ok(!/Nseya\s+Groupe?\b/i.test(COMPANY.group),
     'and the word order is "Groupe Nseya", matching the registered office at Groupe Nseya House');
  ok(COMPANY.name === "ETABLIX" && /15405437/.test(JSON.stringify(COMPANY)) === false,
     "COMPANY holds the trading name and NOT the company number — the number belongs in a signature block and a privacy notice, and an object imported by a browser page is neither",
     COMPANY.name);
}

console.log("\n=== the outbound signature block carries the legal entity, not the brand ===\n");
{
  // THE RULE: anything with a signature block carries "ETABLIX, part of JNN
  // GLOBAL LTD, company 15405437". The LinkedIn carve-out is for a comment with
  // no signature block and a 90-word ceiling. An email has both a signature
  // block and a "Kind regards", so the carve-out cannot reach it — and this is
  // the document a procurement officer files and checks.
  const comms = text(path.join(ROOT, "backend/lib/comms.js"));
  ok(/part of JNN GLOBAL LTD, company 15405437/.test(comms),
     "the plain-text and HTML signature blocks name JNN GLOBAL LTD with the company number");
  const blocks = (comms.match(/part of JNN GLOBAL LTD, company 15405437/g) || []).length;
  ok(blocks >= 2,
     `both signature blocks carry it, not one — a plain-text footer that differs from the HTML footer is two companies to a reader who sees both (found ${blocks})`,
     blocks);
  // readable() strips the comments, including the one above the signature
  // block that quotes the old banner in order to explain why it changed.
  /*
   * EVERY SURFACE THAT STAMPS A LETTERHEAD, NOT JUST THE EMAIL ONE.
   *
   * This read comms.js alone, and comms.js is not the only file that prints a
   * wordmark. backend/routes/docs.js builds the letterhead on every document
   * the platform generates — quotations, scopes, notices, the specimen a
   * prospect downloads — and it carried "PART OF GROUPE NSEYA" from before
   * the correction until 28 December 2026, passing this suite every day,
   * because the assertion named one file instead of asking the question of
   * all of them.
   *
   * That is the same shape as the failure the correction was about: the
   * banner was fixed on the website while the email kept it. Fixing the email
   * while the document generator kept it is the third verse. So the check is
   * now over every file that renders a wordmark, and a fourth one added
   * tomorrow is covered without anybody remembering to add it here.
   */
  const stamping = [
    ...walk(path.join(ROOT, "backend/lib")),
    ...walk(path.join(ROOT, "backend/routes")),
  ].filter((f) => /\.(js|mjs|cjs)$/.test(f) && /wordmark|INTEGRATED SITE SERVICES/i.test(text(f)));
  ok(stamping.length >= 2,
     `${stamping.length} modules render a letterhead — the check covers all of them rather than one by name`,
     stamping.map((f) => path.relative(ROOT, f)).join(", "));
  const endorsing = stamping.filter((f) => /PART OF GROUPE NSEYA/i.test(readable(f)));
  ok(endorsing.length === 0,
     'AND NONE SAYS "PART OF GROUPE NSEYA" — that is the endorsement form, asserting a parent entity above a single registered company, and it was live in every email for two days after the website was corrected',
     endorsing.map((f) => path.relative(ROOT, f)).join(", ") || "none");
  ok(/Groupe Nseya House/.test(comms),
     "the registered office keeps the building name, which is a postal address and not a claim about structure");
}

console.log("\n=== the mark itself is unchanged, so nothing about it needed updating ===\n");
{
  const mark = text(path.join(ROOT, "frontend/public/img/logo-mark.svg"));
  ok(/#1c2621/i.test(mark) && /#c9a35c/i.test(mark),
     "the hand-built mark keeps its own hex values — the supplied artwork is lossy, so a sampled colour is within compression noise of the truth and is not authoritative for a brand colour",
     mark.match(/#[0-9a-f]{6}/gi));
  ok(fs.existsSync(path.join(ROOT, "brand/source")),
     "and the supplied artwork is kept as source rather than published");
}

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
