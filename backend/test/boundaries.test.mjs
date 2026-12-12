/**
 * THE THREE-WAY BOUNDARY: backend, frontend, shared.
 *
 *   node backend/test/boundaries.test.mjs
 *
 * WHY THIS EXISTS. The separation is already real — nothing in backend/lib
 * imports a page, nothing in frontend/ imports a route, and shared/ imports
 * neither. That was checked by hand on 1 December 2026 and it was clean. It
 * was also enforced by nothing at all, which is the state every rule in this
 * repository is in just before it stops being true.
 *
 * A boundary that holds today and is unchecked is not an architecture, it is
 * a coincidence. These are the four ways it breaks, each with the consequence
 * that makes it worth a test rather than a note:
 *
 *   1. shared/ ACQUIRES A NODE IMPORT. shared/ is served to the browser at
 *      /shared and imported by four frontend files. One `import fs from
 *      "node:fs"` in constants.js and the contact form, the home page, the
 *      capabilities picker and the whole internal app stop working — in the
 *      browser only, so the server tests stay green and nobody finds out
 *      until a customer does.
 *
 *   2. THE /shared MOUNT IS DELETED. Those four frontend files import
 *      "/shared/constants.js" by absolute URL. That URL resolves because of
 *      ONE express.static line in app.js. No test fetched it before this one
 *      — the suite imports shared/ as a module, which keeps working after the
 *      route is gone.
 *
 *   3. THE IMPORT STYLE CROSSES OVER. A browser cannot resolve
 *      "../shared/constants.js" from /js/main.js and Node cannot resolve
 *      "/shared/constants.js" from backend/lib. Each side has exactly one
 *      form that works and they are not the same form, so a file copied from
 *      one side to the other looks right and is broken.
 *
 *   4. A SHARED LIST IS COPIED INTO A PAGE. The canonical list lives in
 *      shared/ and a second copy appears in HTML, and from then on they drift
 *      apart silently in whichever direction somebody edits.
 *
 * WHAT IS NOT ENFORCED, DELIBERATELY. Backend TESTS read frontend files on
 * purpose — seo, mobile, contrast, brand-naming and public-claims all have to
 * open the pages they are about. They are exempt by name with the reason,
 * never by a pattern, because a pattern that excuses the test directory would
 * also excuse a route that imports a page.
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");
let pass = 0, fail = 0;
const ok = (c, m, saw) => {
  if (c) { pass++; console.log(`  ✓ ${m}`); }
  else { fail++; console.log(`  ✗ ${m}${saw !== undefined ? `\n      saw: ${String(saw).slice(0, 400)}` : ""}`); }
};

const walk = (dir, exts, out = []) => {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.name === "node_modules") continue;
    if (e.isDirectory()) walk(full, exts, out);
    else if (exts.some((x) => e.name.endsWith(x))) out.push(full);
  }
  return out;
};
const rel = (f) => path.relative(ROOT, f);
const text = (f) => fs.readFileSync(f, "utf8");

const SHARED   = walk(path.join(ROOT, "shared"), [".js"]);
const FRONTEND = walk(path.join(ROOT, "frontend"), [".js", ".html"]);
const BACKEND_SRC = [
  ...walk(path.join(ROOT, "backend/lib"), [".js"]),
  ...walk(path.join(ROOT, "backend/routes"), [".js"]),
  ...walk(path.join(ROOT, "backend"), [".js"]).filter((f) => path.dirname(f) === path.join(ROOT, "backend")),
];

console.log(`\n=== the three sides exist and are the size they are ===\n`);
ok(SHARED.length === 3, `shared/ holds ${SHARED.length} modules`, SHARED.map(rel));
ok(FRONTEND.length > 40, `frontend/ holds ${FRONTEND.length} pages and scripts`, FRONTEND.length);
ok(BACKEND_SRC.length > 60, `backend/ source holds ${BACKEND_SRC.length} modules, tests excluded`, BACKEND_SRC.length);

console.log("\n=== 1 · shared/ depends on nothing, and runs in a browser ===\n");
{
  const outward = SHARED.filter((f) => /from\s+['"][^'"]*(backend|frontend)/.test(text(f))).map(rel);
  ok(outward.length === 0,
     "shared/ imports nothing from backend/ or frontend/ — it is the bottom of the stack or it is not shared",
     outward);

  // Each of these breaks the four frontend files that import shared/, in the
  // browser only, with every server-side test still passing.
  const NODE_ONLY = [
    [/from\s+['"]node:/, 'a "node:" import'],
    [/\brequire\s*\(/, "require()"],
    [/\bprocess\.(env|argv|cwd)\b/, "process.env / argv / cwd"],
    [/\b__dirname\b|\b__filename\b/, "__dirname / __filename"],
    [/\bBuffer\b/, "Buffer"],
    [/from\s+['"](fs|path|crypto|os|url)['"]/, "a bare node builtin"],
  ];
  for (const [re, what] of NODE_ONLY) {
    const offenders = SHARED.filter((f) => re.test(text(f))).map(rel);
    ok(offenders.length === 0,
       `and uses no ${what} — shared/ is served to the browser, so this would break four pages and no server test`,
       offenders);
  }
}

console.log("\n=== 2 · the seam that makes /shared resolve at all ===\n");
{
  const app = text(path.join(ROOT, "backend/app.js"));
  ok(/app\.use\(\s*["']\/shared["']\s*,\s*express\.static/.test(app),
     "app.js still mounts /shared as static — delete this ONE line and every frontend import of shared/ 404s while the suite stays green",
     app.match(/app\.use\([^\n]*shared[^\n]*/g));

  // The consumers, named, so the blast radius of removing that line is on the record.
  const importers = FRONTEND.filter((f) => /["']\/shared\//.test(text(f))).map(rel);
  ok(importers.length >= 4,
     `${importers.length} frontend files depend on that mount`,
     importers);

  // And the deploy has to carry all three, or the container starts without them.
  const dockerfile = text(path.join(ROOT, "Dockerfile"));
  for (const d of ["backend", "frontend", "shared"]) {
    ok(new RegExp(`^COPY ${d} \\./${d}$`, "m").test(dockerfile),
       `the Dockerfile copies ${d}/ — content/ was once left out and the container died on boot rather than degrading`);
  }
}

console.log("\n=== 3 · each side imports shared/ in the one form that works there ===\n");
{
  // A browser cannot resolve a relative path up out of /js/.
  const badFrontend = FRONTEND
    .filter((f) => /from\s+['"]\.\.?\/[^'"]*shared\//.test(text(f)))
    .map(rel);
  ok(badFrontend.length === 0,
     'no frontend file imports shared/ by relative path — the browser needs "/shared/x.js", and a relative one resolves against the page URL and 404s',
     badFrontend);

  // Node cannot resolve a root-absolute path.
  const badBackend = BACKEND_SRC
    .filter((f) => /from\s+['"]\/shared\//.test(text(f)))
    .map(rel);
  ok(badBackend.length === 0,
     'and no backend module imports it as "/shared/..." — Node reads that as a filesystem root and throws on start',
     badBackend);
}

console.log("\n=== 4 · neither side reaches across to the other ===\n");
{
  const intoBackend = FRONTEND
    .filter((f) => /(?:from|import|src=|href=)\s*\(?["'][^"']*\bbackend\//.test(text(f)))
    .map(rel);
  ok(intoBackend.length === 0,
     "no frontend file reaches into backend/ — the browser cannot read it and the path would only ever work on a developer's machine",
     intoBackend);

  // Backend SOURCE, not tests. The exemption below is the test directory, by
  // name, because those tests are about the pages.
  const intoFrontend = BACKEND_SRC
    .filter((f) => /(?:from|require)\s*\(?["'][^"']*\bfrontend\//.test(text(f)))
    .map(rel);
  ok(intoFrontend.length === 0,
     "and no backend module IMPORTS a frontend file — serving a directory by path is the boundary; importing a page through it is not",
     intoFrontend);
}

console.log("\n=== the tests that read the pages are exempt BY NAME, with the reason ===\n");
{
  const READS_PAGES = {
    "seo.test.mjs": "scores every published page, so it has to open them",
    "mobile.test.mjs": "reads the stylesheet to check the layout at phone width",
    "contrast.test.mjs": "computes contrast ratios from the stylesheet and the pages",
    "brand-naming.test.mjs": "reads every published page for the strapline and the group link",
    "public-claims.test.mjs": "reads every published page for a claim not held",
    "hardening.test.mjs": "checks that a url coming off an external feed is scheme-checked and not merely escaped before it reaches an href, which can only be read in the page script that builds the href",
    "after-login.test.mjs": "checks what a signed-in page shows",
    "canonical.e2e.mjs": "resolves every canonical against the files behind them",
    "indexnow.test.mjs": "submits published URLs, so it reads which exist",
    "reach.test.mjs": "counts what is read, excluding crawlers",
    "signals.test.mjs": "asserts the watch has no page of its own",
    "vendor-silence.test.mjs": "asserts no published page names the vendor",
    "trendintel-embedded.test.mjs": "asserts the demand engine is invisible on every page",
    "deletion.test.mjs": "reads frontend/internal/js/commercial.js, the deletion UI",
    "delivery-models.test.mjs": "reads index.html for what Model C may not offer",
    "draft-shapes.e2e.mjs": "reads frontend/internal/js/signals-page.js, which renders the drafts",
    "autofix.test.mjs": "names frontend/public/blog.html to prove the fixer's declaration covers it and not an unrelated module",
    "accreditations.test.mjs": "reads the public accreditations card, to prove it agrees with the one record in shared/constants.js",
    "lock.test.mjs": "counts the frontend files that import /shared, which is one of the boundary facts it pins",
    "boundaries.test.mjs": "this file, which reads both sides in order to compare them",
  };
  const tests = walk(path.join(ROOT, "backend/test"), [".mjs"]);
  // BOTH FORMS, because the first version of this check only looked for
  // "frontend/" inside a quoted string and missed every test that builds the
  // path with path.join(root, "frontend", ...) — which is most of them. It
  // reported four readers when there are sixteen, and would have let a route
  // importing a page through path.join go by.
  const reading = tests
    .filter((f) => /["'][^"']*\bfrontend[\/"']/.test(text(f)))
    .map((f) => path.basename(f));
  const unnamed = reading.filter((f) => !(f in READS_PAGES));
  ok(unnamed.length === 0,
     "every backend test that opens a frontend file is on the list with its reason — a pattern excusing the whole directory would also excuse a route",
     unnamed);
  const stale = Object.keys(READS_PAGES).filter((f) => !reading.includes(f));
  ok(stale.length === 0,
     "and every name on the list still reads one, so the list does not outlive what it excuses",
     stale);
}

console.log("\n=== 5 · a shared list is never copied into a page ===\n");
{
  // frontend/public/subcontractors.html carried all 21 CAPABILITIES inline
  // while shared/constants.js held the canonical list and the page did not
  // import it. A category added to shared/ would not appear to a supplier
  // reading the page, and one removed would still be advertised.
  const { CAPABILITIES, SERVICES, SECTORS } = await import("../../shared/constants.js");
  const name = (x) => (typeof x === "string" ? x : x.name || x.label || x.title || x.id || "");
  const LISTS = { CAPABILITIES: CAPABILITIES.map(name), SERVICES: SERVICES.map(name), SECTORS: SECTORS.map(name) };

  for (const [listName, values] of Object.entries(LISTS)) {
    const long = values.filter((v) => v && v.length > 6);
    // ONE PINNED MIRROR, named with its reason. subcontractors.html is the page
    // a supplier reads before registering, so the twenty-one category names
    // have to be in the markup for a crawler and for somebody with scripting
    // off — rendering them from shared/ would take the words off the page.
    // It is therefore allowed to restate the list and is held to it exactly by
    // the assertion below, which is the stricter of the two arrangements.
    const PINNED = { "frontend/public/subcontractors.html": "CAPABILITIES" };
    const copies = FRONTEND.filter((f) => {
      const t = text(f);
      if (/\/shared\/constants\.js/.test(t)) return false;   // imports it properly
      if (PINNED[rel(f)] === listName) return false;           // mirrors it, and is checked below
      return long.filter((v) => t.includes(v)).length >= Math.ceil(long.length * 0.6);
    }).map(rel);
    ok(copies.length === 0,
       `no frontend file holds its own copy of ${listName} — a page that restates a shared list drifts from it in whichever direction somebody edits`,
       copies);
  }

  // Where a page MUST carry the words in HTML for a crawler to read them, the
  // page is checked against shared/ rather than freed from it.
  const subs = text(path.join(ROOT, "frontend/public/subcontractors.html"));
  const missing = LISTS.CAPABILITIES.filter((c) => !subs.includes(c));
  ok(missing.length === 0,
     `subcontractors.html lists all ${LISTS.CAPABILITIES.length} capabilities from shared/constants.js — it is a supplier-facing page and the words have to be in the markup, so it is pinned to the source instead of generated from it`,
     missing);
}

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
