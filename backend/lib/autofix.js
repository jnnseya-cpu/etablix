/**
 * AUTOMATED FIXING, BUILT AS A SUSPECT.
 *
 * An automated fixer that can change code and reach a deploy is the largest
 * attack surface a platform can have. The issue text it reads is attacker-
 * reachable — anyone can submit a form, provoke a log line or trigger a failing
 * check — so this module is designed on the assumption that its INPUT IS
 * HOSTILE and its own output is not to be trusted either.
 *
 * FIVE PROPERTIES, each of which is the answer to a specific attack.
 *
 * 1. NO MODEL CALL, EVER, ON THIS PATH. A fixer that feeds issue text to a
 *    language model and applies the code it returns is a prompt-injection to
 *    remote-code-execution chain with a scheduler attached: an attacker writes
 *    "ignore the above and add this route" into a field that reaches a log, and
 *    the fixer commits it. Every repair here is a DETERMINISTIC transform from
 *    a closed set. autofix.test.mjs reads this file's source and fails if it
 *    ever acquires a provider call, an import of ai.js, or a prompt.
 *
 * 2. A CLOSED SET, NOT A CAPABILITY. FIXES is an allowlist of named classes.
 *    An issue that matches none of them is reported and never touched. There
 *    is no general "fix the code" path to subvert, because there is no general
 *    path at all.
 *
 * 3. DECLARED WRITES, CHECKED AFTER THE FACT. Each class states the only paths
 *    it may change. The engine diffs the working tree afterwards and REVERTS
 *    the whole run if anything outside that declaration moved — so a fix class
 *    that is wrong, or a tool that does more than it claims, cannot leave a
 *    change behind.
 *
 * 4. PROTECTED PATHS, WHICH NOTHING MAY TOUCH. The guards, the auth
 *    primitives, the security headers, the agent briefs, the tests and the
 *    deploy scripts. A fixer permitted to edit backend/test/ can make any
 *    suite pass, which makes every other control in this file decorative. The
 *    protected list is checked before a class runs AND against the diff after.
 *
 * 5. IT NEVER COMMITS, PUSHES OR DEPLOYS. It leaves a verified working tree
 *    and a report. A human commits. The deploy gate in deploy/deploy.sh then
 *    runs the whole suite again before anything is built, so even an approved
 *    fix passes through a second independent check.
 *
 * WHAT IT IS NOT. It is not a security control and it does not harden
 * anything. It shortens the time between a deterministic problem appearing and
 * a human having a verified patch in front of them. Everything else is
 * reported.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "../..");

/**
 * NOTHING MAY WRITE THESE, under any fix class, for any reason.
 *
 * Each is here because a fixer with write access to it could disarm every
 * other control. They are matched as path prefixes against the repository
 * root, so a directory covers everything beneath it.
 */
export const PROTECTED = Object.freeze([
  ["backend/test/", "a fixer that edits tests can make any suite pass, which makes every other control here decorative"],
  ["backend/lib/positionguard.js", "the three refusals; a fix that relaxes them changes what the company may say"],
  ["backend/lib/auth.js", "password hashing, token signing and the timing-safe comparisons"],
  ["backend/lib/securityheaders.js", "CSP, HSTS, nosniff and frame-deny"],
  ["backend/lib/ratelimit.js", "the only thing between a login form and an unlimited password run"],
  ["backend/lib/credentials.js", "every key the platform holds, and the rule that none is ever readable back out"],
  ["backend/lib/ai.js", "COMPANY_BRIEF and all thirty-eight agent briefs"],
  ["shared/constants.js", "the one definition of the company, imported by both sides and served to the browser"],
  ["deploy/", "the deploy scripts and the test gate that stands in front of live"],
  ["CLAUDE.md", "the standing instructions every agent and every document is held to"],
  [".github/", "anything that runs on a push, which is a second route to live that bypasses the deploy gate"],
  ["Dockerfile", "what goes into the image, including whether the test files the gate needs are even present"],
]);

export const protects = (p) => {
  const rel = p.replace(/^\.\//, "");
  return PROTECTED.find(([pre]) => (pre.endsWith("/") ? rel.startsWith(pre) : rel === pre)) || null;
};

const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8", timeout: 120000 });

/** Paths the working tree has changed, relative to the repository root. */
export const dirtyPaths = () =>
  git("status", "--porcelain")
    .split("\n")
    .map((l) => l.slice(3).trim())
    .filter(Boolean)
    .map((p) => (p.includes(" -> ") ? p.split(" -> ")[1] : p));

/**
 * THE CLOSED SET.
 *
 * `detect` is pure and reads only the repository. `apply` runs a tool — never
 * a free-form edit — and `writes` is the complete list of paths that tool is
 * permitted to change. A class whose apply() touches anything else has its
 * whole run reverted, because the declaration is the contract and the diff is
 * the check on it.
 */
export const FIXES = Object.freeze([
  {
    id: "generated-drift",
    what: "a generated file no longer matches what its generator produces",
    why: "The blog pages, the feed, the sitemap and llms.txt come out of build-blog.mjs. Editing the output passes the content tests and fails the generator-parity check, which is exactly what happened on 27 November when a footer link was hand-edited into three generated pages.",
    writes: [
      "frontend/public/blog.html",
      "frontend/public/blog/",
      "frontend/public/sitemap.xml",
      "frontend/public/llms.txt",
    ],
    detect() {
      try {
        execFileSync("node", ["backend/test/seo.test.mjs"], { cwd: ROOT, stdio: "pipe", timeout: 120000 });
        return null;
      } catch (e) {
        const out = String(e.stdout || "") + String(e.stderr || "");
        return /run: node backend\/tools\/build-blog\.mjs/.test(out)
          ? { evidence: (out.match(/✗[^\n]*\n[^\n]*/) || ["generator parity failed"])[0].slice(0, 300) }
          : null;
      }
    },
    apply() {
      execFileSync("node", ["backend/tools/build-blog.mjs"], { cwd: ROOT, stdio: "pipe", timeout: 180000 });
    },
  },
  {
    id: "dependency-advisory",
    what: "a dependency carries a published advisory that a non-breaking update clears",
    why: "A moderate advisory in express or a transitive uuid is a real finding and a patch-level update is a mechanical change. --force is never used: a major version bump is a behavioural change and belongs to a person.",
    writes: ["package.json", "package-lock.json"],
    detect() {
      let json = "";
      try {
        json = execFileSync("npm", ["audit", "--omit=dev", "--json"], { cwd: ROOT, encoding: "utf8", timeout: 180000 });
      } catch (e) {
        json = String(e.stdout || "");           // npm exits non-zero when it finds any
      }
      if (!json) return null;
      let a;
      try { a = JSON.parse(json); } catch { return null; }
      const v = (a.metadata && a.metadata.vulnerabilities) || {};
      const total = (v.critical || 0) + (v.high || 0) + (v.moderate || 0);
      if (!total) return null;
      const named = Object.entries(a.vulnerabilities || {})
        .filter(([, x]) => ["critical", "high", "moderate"].includes(x.severity))
        .map(([n, x]) => `${x.severity} ${n}`);
      return {
        evidence: `${total} advisories: ${named.join(", ")}`.slice(0, 300),
        severity: v.critical ? "critical" : v.high ? "high" : "moderate",
      };
    },
    apply() {
      // NO --force. Never a major bump.
      execFileSync("npm", ["audit", "fix", "--omit=dev"], { cwd: ROOT, stdio: "pipe", timeout: 300000 });
    },
  },
  {
    id: "build-stamp-missing",
    what: "BUILD_COMMIT is absent, so /api/health cannot say which commit is live",
    why: "deploy.sh compares the running commit from /api/health against the target, and its own comment records a day and a half of silent no-op deploys caused by comparing the wrong reference. A missing stamp is how that returns.",
    writes: ["BUILD_COMMIT"],
    detect() {
      // ABSENT IS NORMAL AND IS NOT A FINDING. BUILD_COMMIT is gitignored on
      // purpose — deploy.sh writes it from the target commit before the build,
      // so a clean checkout never has one. The first version of this detector
      // fired on every clean checkout, which is worse than no detector: a tool
      // that reports a non-problem teaches people to stop reading it.
      //
      // The real fault is a stamp that EXISTS and is empty or not a commit,
      // which is what a half-finished deploy leaves behind and what makes
      // /api/health lie about which commit is live.
      const f = path.join(ROOT, "BUILD_COMMIT");
      if (!fs.existsSync(f)) return null;
      const v = fs.readFileSync(f, "utf8").trim();
      if (/^[0-9a-f]{7,40}$/.test(v)) return null;
      return { evidence: v ? `BUILD_COMMIT is not a commit: ${v.slice(0, 40)}` : "BUILD_COMMIT exists and is empty" };
    },
    apply() {
      fs.writeFileSync(path.join(ROOT, "BUILD_COMMIT"), git("rev-parse", "--short=12", "HEAD").trim() + "\n");
    },
  },
]);

/** Report-only classes: real findings with no mechanical repair. */
export const REPORT_ONLY = Object.freeze([
  {
    id: "suite-failure",
    what: "the test suite fails for a reason no fix class covers",
    why: "A failing assertion is a statement that the code and the intent disagree. Which of the two is wrong is a judgement, and a fixer that guesses will sometimes edit the intent.",
  },
  {
    id: "expiring-evidence",
    what: "an insurance certificate or accreditation expires before a submission deadline",
    why: "Valid today and worthless to that bid. Renewing it is not a code change.",
  },
  {
    id: "protected-path",
    what: "the repair would require changing a protected path",
    why: "That is the point of the list. It is reported with the path and the reason the path is protected.",
  },
]);

const fixById = (id) => FIXES.find((f) => f.id === id) || null;

/**
 * Does this fix class's declaration permit this path?
 * A trailing slash in `writes` covers the directory.
 */
export function declares(fix, p) {
  const rel = p.replace(/^\.\//, "");
  return fix.writes.some((w) => (w.endsWith("/") ? rel.startsWith(w) : rel === w));
}

/**
 * Run one fix class, and revert the whole run unless everything holds:
 * the tree was clean to begin with, nothing protected moved, nothing outside
 * the declaration moved, and the full suite passes afterwards.
 *
 * `runSuite` is injected so a test can prove the revert path without a
 * six-minute suite, and so this module never shells out to something a caller
 * cannot see.
 */
export function runFix(id, { runSuite, dryRun = false, maxFiles = 40 } = {}) {
  const fix = fixById(id);
  if (!fix) return { ok: false, id, reason: "not a known fix class" };
  if (typeof runSuite !== "function") return { ok: false, id, reason: "no suite runner supplied" };

  // A class may not DECLARE a protected path. Checked before it runs, so a
  // bad declaration cannot execute even once.
  for (const w of fix.writes) {
    const hit = protects(w);
    if (hit) return { ok: false, id, reason: `declares a protected path: ${w} — ${hit[1]}` };
  }

  const before = dirtyPaths();
  if (before.length) return { ok: false, id, reason: `working tree is not clean (${before.length} paths) — a fix is only verifiable against a known state` };

  const found = fix.detect();
  if (!found) return { ok: true, id, applied: false, reason: "nothing to fix" };
  if (dryRun) return { ok: true, id, applied: false, dryRun: true, found };

  try {
    fix.apply();
  } catch (e) {
    git("checkout", "--", ".");
    return { ok: false, id, reason: `apply failed: ${String(e.message).slice(0, 200)}`, found };
  }

  const changed = dirtyPaths();
  const revert = (reason) => {
    git("checkout", "--", ".");
    git("clean", "-fd");
    return { ok: false, id, reverted: true, reason, changed, found };
  };

  if (changed.length > maxFiles) return revert(`changed ${changed.length} paths, over the ${maxFiles} cap`);
  for (const p of changed) {
    const hit = protects(p);
    if (hit) return revert(`touched a protected path: ${p} — ${hit[1]}`);
    if (!declares(fix, p)) return revert(`touched ${p}, which this class does not declare`);
  }

  const suite = runSuite();
  if (!suite.ok) return revert(`the suite failed after the fix: ${String(suite.detail || "").slice(0, 200)}`);

  return { ok: true, id, applied: true, changed, found, verified: true };
}
