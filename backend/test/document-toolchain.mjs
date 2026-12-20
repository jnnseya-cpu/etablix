/**
 * IS THERE A DOCUMENT TOOLCHAIN ON THIS MACHINE, AND SAY SO IF NOT.
 *
 * Two suites — bid-documents.test and render-brief.test — build a real .docx
 * and a real .pdf and then read them back, which is the only way to test what
 * a document actually SAYS rather than what a template meant to say. That
 * needs the `docx` module and, for the PDF, Playwright driving Chromium.
 *
 * NEITHER IS A PROJECT DEPENDENCY, deliberately. business/policies/brand.cjs
 * resolves both from the globally installed modules and says why: they belong
 * to the machine a document is built on, not to a web server that never builds
 * one. backend/ requires neither, and the running application does not care.
 *
 * WHAT THAT COST, AND WHY THIS FILE EXISTS. deploy.sh runs the full suite on
 * the VPS as its gate before it will build anything. The VPS has no global
 * `docx` and no Chromium, so both suites died on `Cannot find module` — and a
 * deploy of the WEBSITE was refused because the server could not build a Word
 * document. Green here, red there, every time, for a reason that had nothing
 * to do with the commit being deployed.
 *
 * Installing the toolchain on the VPS is the wrong answer: it is Chromium,
 * about four hundred megabytes, on a box already running the live container,
 * so that a deploy gate can check the wording of a bid document.
 *
 * SO THEY SKIP, LOUDLY, AND SAY WHAT IS NOT VERIFIED. That is the pattern
 * internal-pages.e2e.mjs already uses for Chromium — which is exactly why it
 * passed on the VPS while these two failed. A skip that announces itself and
 * names the consequence is honest; a deploy blocked by a missing Word library
 * is not.
 *
 * WHERE THE DOCUMENTS ARE ACTUALLY CHECKED is the machine they are built on.
 * If you are changing a document builder, you are on such a machine, and these
 * suites run in full. The gate's job is to stop a bad commit reaching the
 * website, and it still does that.
 */
import { execSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";

const req = createRequire(import.meta.url);

/**
 * Resolved the same way brand.cjs resolves it, so this cannot drift from the
 * thing it is reporting on: the env override first, then the global modules.
 */
export function documentToolchain() {
  let globalModules = "";
  try {
    globalModules = execSync("npm root -g", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch { /* no npm, or no global root — treated as absent below */ }

  const docx = process.env.ETABLIX_DOCX || (globalModules ? path.join(globalModules, "docx") : "docx");
  try {
    req.resolve(docx);
    return { present: true, docx };
  } catch {
    return {
      present: false,
      docx,
      why: `the "docx" module is not installed on this machine (looked for ${docx})`,
    };
  }
}

/**
 * Print the skip the way internal-pages.e2e prints its one, and return true
 * when the caller should stop. The consequence is named every time, because a
 * skip nobody reads is a test that quietly stopped existing.
 */
export function skipWithoutToolchain(heading) {
  const tc = documentToolchain();
  if (tc.present) return false;
  /*
   * A MARKER THE RUNNER CAN SEE, not only a sentence a person could.
   *
   * The first version of this printed its reason into the suite's own log
   * file — which run-all.sh redirects and nobody opens — so the summary line
   * read "bid-documents.test  ok" for a suite that had run nothing at all.
   * That is exactly the defect lock.test exists to prevent ("a test that is
   * not run is a file that looks like one"), reintroduced by the fix for it.
   * run-all.sh greps for this prefix and prints "skipped" instead of "ok".
   */
  console.log(`SUITE-SKIPPED: ${tc.why}`);
  console.log(`\n=== ${heading} ===\n`);
  console.log(`  — skipped: ${tc.why}.`);
  console.log("    The documents are NOT verified on this machine. They are verified where");
  console.log("    they are built; see backend/test/document-toolchain.mjs for why a deploy");
  console.log("    gate does not install Chromium to read a Word file.\n");
  return true;
}
