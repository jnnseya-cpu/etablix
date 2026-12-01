/**
 * THE FIXER IS THE ATTACK SURFACE, SO THIS TESTS IT AS ONE.
 *
 *   node backend/test/autofix.test.mjs
 *
 * An automated repair loop that can change code and reach a deploy is the most
 * dangerous component in a platform, and the usual way it is built makes it
 * worse: read the failing issue, hand the text to a model, apply what comes
 * back. The issue text is attacker-reachable — a form field, a log line, a
 * check-run name — so that design is prompt injection to code execution with
 * a scheduler attached.
 *
 * These assertions are the proof that this one is not that. They are written
 * as an attacker would: what would I need in order to get arbitrary code into
 * a deploy through the fixer, and is each of those routes closed?
 */
import fs from "node:fs";
import path from "node:path";
import {
  FIXES, PROTECTED, REPORT_ONLY, protects, declares, runFix,
} from "../lib/autofix.js";

const ROOT = path.resolve(import.meta.dirname, "../..");
let pass = 0, fail = 0;
const ok = (c, m, saw) => {
  if (c) { pass++; console.log(`  ✓ ${m}`); }
  else { fail++; console.log(`  ✗ ${m}${saw !== undefined ? `\n      saw: ${String(saw).slice(0, 300)}` : ""}`); }
};
const src = fs.readFileSync(path.join(ROOT, "backend/lib/autofix.js"), "utf8");
const code = src.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^[ \t]*\/\/.*$/gm, " ");

console.log("\n=== 1 · THERE IS NO MODEL ON THIS PATH, so there is nothing to inject into ===\n");
{
  // THESE TEST WHAT THE CODE DOES, NOT WHICH WORDS IT CONTAINS.
  //
  // The first version failed on "COMPANY_BRIEF" and on "deploy/" — both of
  // which appear in the PROTECTED list as the REASON a path is closed, which
  // is the opposite of calling them. A guard that fails on the vocabulary of
  // its own rule is the fourth of those this fortnight, so these look for the
  // construct: an import, a call, a prompt being assembled.
  for (const [re, what] of [
    [/from\s+["'][^"']*(anthropic|openai)/i, "an import of a model SDK"],
    [/messages\.create|chat\.completions|\.invoke\s*\(/i, "a model invocation"],
    [/from\s+["'][^"']*\bai\.js["']/, "an import of ai.js"],
    [/\b(system|prompt|messages)\s*:/, "a prompt object being built"],
    [/\bfetch\s*\(|https?:\/\/[a-z]/, "an outbound request"],
  ]) {
    ok(!re.test(code),
       `autofix.js contains no ${what} — a fixer that asks a model what to do is a fixer an attacker can talk to`,
       (code.match(re) || [])[0]);
  }
  ok(/execFileSync/.test(code) && !/\bexecSync\b|\bspawn\b\(|child_process["']\s*\)\s*\.\s*exec\b/.test(code),
     "and it runs tools through execFileSync with an argument array, never a shell string — there is no command line for a path or a package name to break out of");
}

console.log("\n=== 2 · THE SET IS CLOSED, so there is no general path to subvert ===\n");
{
  ok(FIXES.length > 0 && FIXES.length <= 10,
     `${FIXES.length} fix classes, each named — a capability to "fix the code" is the thing being refused here`, FIXES.length);
  for (const f of FIXES) {
    ok(typeof f.detect === "function" && typeof f.apply === "function" && Array.isArray(f.writes) && f.writes.length > 0,
       `${f.id}: detects, applies, and declares the paths it may write`, JSON.stringify(f.writes));
    ok(typeof f.why === "string" && f.why.length > 80,
       `${f.id}: and records why a machine is allowed to do it at all`);
  }
  ok(runFix("anything-else", { runSuite: () => ({ ok: true }) }).ok === false,
     "an id that is not in the set is refused rather than attempted");
  ok(REPORT_ONLY.some((r) => r.id === "suite-failure"),
     "a plain test failure is REPORT-ONLY — which of the code or the intent is wrong is a judgement, and a fixer that guesses will sometimes edit the intent");
}

console.log("\n=== 3 · THE PROTECTED PATHS, which are the ones that would disarm everything else ===\n");
{
  const must = [
    ["backend/test/suite.test.mjs", "the test directory"],
    ["backend/lib/positionguard.js", "the three refusals"],
    ["backend/lib/auth.js", "password hashing and token signing"],
    ["backend/lib/securityheaders.js", "CSP and HSTS"],
    ["backend/lib/ratelimit.js", "the login limiter"],
    ["backend/lib/ai.js", "the agent briefs"],
    ["shared/constants.js", "the company definition both sides import"],
    ["deploy/deploy.sh", "the deploy and its test gate"],
    ["CLAUDE.md", "the standing instructions"],
    ["Dockerfile", "what goes into the image"],
    [".github/workflows/ci.yml", "anything that runs on a push"],
  ];
  for (const [p, what] of must) ok(protects(p), `${what} is protected (${p})`);
  ok(!protects("frontend/public/blog.html"), "and an ordinary generated page is not, or the fixer could do nothing at all");
  ok(PROTECTED.every(([, why]) => typeof why === "string" && why.length > 30),
     "every protected path carries the reason it is protected, so the list can be argued with rather than only obeyed");

  // The single most important one.
  ok(protects("backend/test/anything.mjs"),
     "A FIXER WITH WRITE ACCESS TO THE TESTS CAN MAKE ANY SUITE PASS, which would make every other control in that file decorative. The whole directory is closed");

  // And no class may even declare one.
  for (const f of FIXES) for (const w of f.writes) {
    ok(!protects(w), `${f.id} does not declare a protected path (${w})`);
  }
}

console.log("\n=== 4 · A CLASS THAT EXCEEDS ITS DECLARATION HAS THE WHOLE RUN REVERTED ===\n");
{
  const gen = FIXES.find((f) => f.id === "generated-drift");
  ok(declares(gen, "frontend/public/blog.html"), "the declaration covers what the generator writes");
  ok(declares(gen, "frontend/public/blog/welfare-on-day-one.html"), "including a file inside a declared directory");
  ok(!declares(gen, "backend/lib/store.js"), "and not an unrelated module");
  ok(!declares(gen, "frontend/public/index.html"), "nor a page its generator does not produce");

  ok(/const changed = dirtyPaths\(\)/.test(code) && /revert\(/.test(code),
     "the engine diffs the working tree AFTER the tool ran and reverts on anything unexpected — the declaration is a contract and the diff is the check on it, so a tool that does more than it claims cannot leave a change behind");
  ok(/if \(before\.length\) return/.test(code),
     "and it refuses to start on a dirty tree, because a fix is only verifiable against a known state");
  ok(/maxFiles/.test(code),
     "with a cap on how many paths one run may touch");
}

console.log("\n=== 5 · IT CANNOT REACH LIVE BY ITSELF ===\n");
{
  for (const [re, what] of [
    [/git\(\s*["']commit/, "commit"],
    [/git\(\s*["']push/, "push"],
    [/git\(\s*["']tag/, "tag"],
    // Again the construct, not the word: PROTECTED names deploy/ and Dockerfile
    // in order to close them.
    [/execFileSync\([^)]*deploy|execFileSync\([^)]*docker/i, "a deploy or a docker command"],
    [/\bsystemctl\b|\bpm2\b|\.listen\s*\(/, "anything that starts or restarts a service"],
  ]) ok(!re.test(code), `autofix.js never calls ${what} — it leaves a verified tree and a report, and a person commits`);

  ok(/runSuite\(\)/.test(code) && /suite\.ok/.test(code),
     "every applied fix is verified by the full suite before the run is allowed to stand");
  ok(/runSuite.*injected|runSuite` is injected|runSuite\b[^\n]*so a test/i.test(src),
     "and the suite runner is injected rather than shelled out to, so the verification cannot be swapped by this module");

  // The second, independent check.
  const deploy = fs.readFileSync(path.join(ROOT, "deploy/deploy.sh"), "utf8");
  ok(/bash backend\/test\/run-all\.sh/.test(deploy),
     "and the deploy gate runs the whole suite again before anything is built, so even an approved fix passes a second independent check");
}

console.log("\n=== 6 · the honest limits are written down, not implied ===\n");
{
  ok(/not a security control/i.test(src),
     "the file states that it is not a security control and hardens nothing — the claim it would be easy to imply");
  ok(REPORT_ONLY.length >= 3 && REPORT_ONLY.every((r) => r.why.length > 40),
     "and every report-only class says why a machine is not allowed to do it", REPORT_ONLY.map((r) => r.id));
}

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
