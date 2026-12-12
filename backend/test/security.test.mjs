/**
 * THE SECURITY CONTROLS THAT EXIST, INVENTORIED, SO NONE LEAVES QUIETLY.
 *
 *   node backend/test/security.test.mjs
 *
 * NOTHING HERE CLAIMS THE PLATFORM CANNOT BE BROKEN INTO. Any system reachable
 * from the internet carries residual risk, and a document saying otherwise is
 * the confident-document-resting-on-a-missing-fact that this repository's own
 * standard names as the worst thing it can produce. What this file does is
 * narrower and worth more: it names each control that is actually in place and
 * fails the build if one is removed.
 *
 * WHY THAT IS THE USEFUL TEST. Controls are not usually attacked, they are
 * deleted — by somebody debugging a CSP that blocked a script, or swapping
 * scrypt for a hash to make a test faster, or lifting a rate limit during a
 * demo. Each is a one-line change that no functional test notices, and each
 * was a real incident somewhere. security.e2e.mjs proves the controls BEHAVE
 * over HTTP; this proves they are still WIRED IN, which is the thing that
 * silently stops being true.
 *
 * THE RESIDUAL RISK IS AT THE BOTTOM OF THIS FILE, named, with owners.
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");
let pass = 0, fail = 0;
const ok = (c, m, saw) => {
  if (c) { pass++; console.log(`  ✓ ${m}`); }
  else { fail++; console.log(`  ✗ ${m}${saw !== undefined ? `\n      saw: ${String(saw).slice(0, 260)}` : ""}`); }
};
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const code = (p) => read(p).replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^[ \t]*\/\/.*$/gm, " ");

console.log("\n=== 1 · passwords at rest ===\n");
{
  const auth = code("backend/lib/auth.js");
  ok(/\bscrypt\b/.test(auth),
     "scrypt, which is deliberately slow and memory-hard — that is the whole point of using it");
  ok(/randomBytes/.test(auth),
     "with a random salt per password, so two identical passwords do not produce identical hashes and one rainbow table does not cover the table");
  ok(/,\s*64\s*\)/.test(auth),
     "and a 64-byte derived key");
  ok(!/createHash\(\s*["'](md5|sha1|sha256)["']\s*\)[\s\S]{0,120}password/i.test(auth),
     "NO FAST HASH IS USED FOR A PASSWORD — sha256 over a password is a password list, and swapping scrypt for it is a one-line change that makes every test faster and the database worthless");
}

console.log("\n=== 2 · comparisons that leak nothing ===\n");
{
  const auth = code("backend/lib/auth.js");
  ok(/crypto\.timingSafeEqual/.test(auth),
     "timingSafeEqual on the secrets — a === comparison on a token returns faster the earlier it differs, which is enough to recover one byte at a time");
  ok(/length\s*[!=]==?\s*\w+\.length|length !== b\.length/.test(auth),
     "with the lengths checked first, because timingSafeEqual throws on a mismatch rather than returning false");
}

console.log("\n=== 3 · session tokens ===\n");
{
  const auth = code("backend/lib/auth.js");
  ok(/createHmac\(\s*["']sha256["']/.test(auth),
     "HMAC-SHA256 over the payload, so a token cannot be edited and re-signed without the secret");
  ok(/SECRET/.test(auth),
     "keyed on a configured secret rather than a constant in the source");
  const deploy = read("deploy/deploy.sh");
  ok(/ETABLIX_TOKEN_SECRET/.test(deploy),
     "and the deploy refuses to start without that secret set — a fresh secret on every restart signs everybody out mid-task, which is how this becomes somebody's afternoon");
}

console.log("\n=== 4 · the response headers ===\n");
{
  const h = read("backend/lib/securityheaders.js");
  for (const [re, what, why] of [
    [/Content-Security-Policy/i, "a Content Security Policy", "the difference between a stored string and executing script"],
    [/Strict-Transport-Security/i, "HSTS", "without it the first request of every session is downgradeable"],
    [/X-Content-Type-Options[\s\S]{0,40}nosniff/i, "nosniff", "this is why an uploaded file cannot be served back as script"],
    [/X-Frame-Options[\s\S]{0,30}DENY/i, "frame-deny", "clickjacking a portal that holds client documents"],
    [/Referrer-Policy/i, "a referrer policy", "a client's URL should not reach a third-party site in a header"],
  ]) ok(re.test(h), `${what} — ${why}`);
  ok(/app\.use\(securityHeaders\(\)\)/.test(code("backend/app.js")),
     "AND THE MIDDLEWARE IS STILL MOUNTED — a header module that nothing calls is the most convincing kind of absent control");
}

console.log("\n=== 5 · the database ===\n");
{
  const store = code("backend/lib/store.js");
  // Interpolation into SQL, excluding the one escaped internal backup target.
  const interpolated = [...store.matchAll(/(?:prepare|exec|run|all|get)\s*\(\s*`[^`]*\$\{[^`]*`/g)]
    .map((m) => m[0].slice(0, 90))
    .filter((q) => !/VACUUM INTO/.test(q));
  ok(interpolated.length === 0,
     "every query is parameterised — the only interpolation left is the backup target in VACUUM INTO, which is an internal path with its quotes escaped and no user ever supplies it",
     interpolated);
  ok(/\.prepare\(/.test(store),
     "and prepared statements are the mechanism, not string building with escaping");
}

console.log("\n=== 6 · uploads ===\n");
{
  // Any join of the upload directory with a value from a record must basename it.
  const routes = fs.readdirSync(path.join(ROOT, "backend/routes")).filter((f) => f.endsWith(".js"));
  const unsafe = [];
  for (const f of routes) {
    const t = code(`backend/routes/${f}`);
    for (const m of t.matchAll(/path\.join\(\s*UPLOAD_DIR\s*,\s*([^)]+)\)/g)) {
      if (!/path\.basename/.test(m[1])) unsafe.push(`${f}: ${m[0].slice(0, 70)}`);
    }
  }
  ok(unsafe.length === 0,
     "every path built under the upload directory passes through path.basename",
     unsafe);

  // AND THE CONTROL THAT ACTUALLY PREVENTS TRAVERSAL, which is not the
  // basename call. The stored name is generated server-side and no part of it
  // comes from the client, so it can never contain a separator in the first
  // place. The basename calls above are depth: they make the property local to
  // each read site instead of depending on a fact established five files away,
  // which is what breaks the day somebody writes `stored: f.originalname`.
  const up = code("backend/lib/uploads.js");
  ok(/filename:\s*\([^)]*\)\s*=>/.test(up),
     "multer is given an explicit filename function rather than keeping the client's name");
  ok(/crypto\.randomBytes\(\d+\)\.toString\("hex"\)/.test(up),
     "THE STORED NAME IS SERVER-GENERATED RANDOMNESS — the client's filename never becomes a path, which is the control; the basename calls are depth on top of it");
  ok(/path\.extname\(file\.originalname\)[\s\S]{0,60}slice\(0,\s*\d+\)/.test(up),
     "and the only part taken from the client is the extension, bounded in length — path.extname cannot return a separator, so it cannot escape the directory");
  ok(/stored:\s*f\.filename/.test(up) && !/stored:\s*f\.originalname/.test(up),
     "the persisted reference is the generated name, never the original — if this line ever changes, every join above is the only thing left");
}

console.log("\n=== 7 · rate limiting, where it earns its place ===\n");
{
  const limited = ["auth", "clients", "leads", "subcontractors"]
    .filter((r) => /ratelimit\.js/.test(read(`backend/routes/${r}.js`)));
  ok(limited.length === 4,
     `the login route and the three public write routes are limited (${limited.join(", ")}) — a login form with no limiter is a password list away from an account`,
     limited);
}

console.log("\n=== 8 · what an error tells a stranger ===\n");
{
  const app = code("backend/app.js");
  ok(/res\.status\(500\)\.json\(\{\s*error:\s*["']Internal server error/.test(app),
     "a 500 says 'Internal server error' and nothing else");
  ok(!/res\.(json|send)\([^)]*err\.stack/.test(app),
     "NO STACK TRACE REACHES A RESPONSE — a stack names file paths, module versions and often the query that failed");
}

console.log("\n=== 9 · the keys ===\n");
{
  const creds = code("backend/lib/credentials.js");
  ok(/kind:\s*["']secret["']/.test(creds),
     "secrets are a declared kind, so they can be handled differently from configuration");
  // The real assertion is in credentials.test: never readable back out.
  ok(/never readable|not readable|readable back out/i.test(read("backend/test/credentials.test.mjs")),
     "and credentials.test holds the rule that no key is ever readable back out — a settings screen showing a key in a field is one screenshot from a leak");
}

console.log("\n=== 10 · dependencies ===\n");
{
  const lock = JSON.parse(read("package-lock.json"));
  ok(lock.lockfileVersion >= 2, "the lockfile pins the whole tree, not just the direct dependencies");
  const pkg = JSON.parse(read("package.json"));
  const loose = Object.entries(pkg.dependencies || {}).filter(([, v]) => /^[\^~]?\s*\*|^latest$/.test(v));
  ok(loose.length === 0, "no dependency floats on * or latest", loose);
  ok(Object.keys(pkg.devDependencies || {}).length === 0,
     "and there are no dev dependencies at all, so the image and the test run use the same tree and nothing is installed in CI that is absent in production");
}

console.log("\n=== 11 · the automated fixer is inside the fence, not outside it ===\n");
{
  const af = code("backend/lib/autofix.js");
  ok(/PROTECTED/.test(af) && /backend\/test\//.test(af),
     "the fixer cannot write the test directory — a repair loop that can edit tests can make any suite pass");
  ok(!/from\s+["'][^"']*(anthropic|openai)/i.test(af) && !/\b(system|prompt|messages)\s*:/.test(af),
     "AND NO MODEL IS CALLED ON THE REPAIR PATH. The issue text a fixer reads is attacker-reachable — a form field, a log line, a check name. Handing it to a model that writes code is prompt injection to code execution with a scheduler attached");
  ok(!/git\(\s*["'](commit|push)/.test(af),
     "and it never commits or pushes: it leaves a verified tree and a person decides");
}

/**
 * ================= THE RESIDUAL RISK, WHICH IS NOT ZERO =================
 *
 * Asserted below only so that it is read, and so that removing the statement
 * is a visible act rather than a silent one.
 *
 * WHAT IS NOT COVERED BY ANYTHING ABOVE:
 *
 *  1. THE HOST. Everything here is application-layer. The VPS, its SSH
 *     exposure, its kernel, the Docker daemon and the reverse proxy are
 *     outside this repository and outside this suite. A compromised host
 *     defeats every control in this file. Owner: Justin Nseya.
 *
 *  2. THE SUPPLY CHAIN. node_modules is trusted at install time. A compromised
 *     publish of any dependency executes in the same process as the store. The
 *     lockfile pins versions, which narrows the window and does not close it.
 *
 *  3. A STOLEN SESSION TOKEN still works until it expires or the account is
 *     deactivated. security.e2e proves deactivation and password reset kill
 *     sessions at once, which is the mitigation; detection of a theft is not
 *     built.
 *
 *  4. NO INDEPENDENT PENETRATION TEST has been carried out. Everything above is
 *     self-assessment by the people who wrote the code, which is the weakest
 *     form of assurance there is, and a PQQ that asks for a test report must be
 *     answered honestly: none exists. THIS IS THE ONE ITEM ON THIS LIST THAT
 *     NO AMOUNT OF CODE CLOSES — it is a purchase, and the value of it is
 *     precisely that the people who wrote this did not do it.
 *     Owner: Justin Nseya.
 *
 *  5. LOGS ARE NOT SHIPPED OFF THE HOST. An attacker with host access can edit
 *     them, so they are evidence of ordinary faults and not of an intrusion.
 *     Half-closed: lib/alerts.js posts to a webhook when one is configured, so
 *     a 5xx and an uncaught exception already leave the box. What does not is
 *     the ordinary request log, and shipping that needs somewhere to ship it
 *     to. Owner: Justin Nseya.
 *
 *  6. TWO CONTAINERS ON DIFFERENT HOSTS still count their rate limits
 *     separately. The login failure counter moved into the store, which is
 *     shared by every process on ONE host and survives a restart; two hosts
 *     with separate volumes need a store neither of them owns. Every
 *     deployment this repository documents is one host.
 *
 *  7. MULTI-FACTOR AUTHENTICATION IS AVAILABLE AND NOT COMPULSORY. TOTP is
 *     built, checked against the RFC 6238 vectors, and enrolled per account
 *     with eight single-use recovery codes. Whether every employee MUST have
 *     it is a decision with a real cost — an operative who cannot sign in on
 *     site is an operative who stops working — and it is the director's to
 *     take, not a default to be slipped in. Until it is taken, an account
 *     without it is a password away.
 *     Owner: Justin Nseya. Recommended: compulsory for admin, today.
 *
 *  8. THE SECOND FACTOR IS TOTP, WHICH CAN BE PHISHED. A person who can be
 *     talked into reading a code aloud can be talked into reading this one.
 *     WebAuthn cannot be relayed that way and is the better answer; it needs a
 *     credential store, a browser ceremony and its own recovery path. Closing
 *     the gap with the weaker mechanism beat leaving it open while the
 *     stronger one was designed, and that is the trade, stated.
 *
 *  9. CLIENT-PORTAL FIELD STRIPPING IS A DENYLIST. routes/clients.js removes
 *     portalToken, internalNotes and margin and sends the rest, so a sensitive
 *     field added later is exposed by default rather than withheld by default.
 *     Nothing is leaking today; the shape is wrong, and it is the shape that
 *     will leak the next field somebody adds.
 *     Owner: Justin Nseya.
 */
console.log("\n=== the residual risk is written down rather than implied ===\n");
{
  const self = read("backend/test/security.test.mjs");
  ok(/THE RESIDUAL RISK, WHICH IS NOT ZERO/.test(self),
     "this file states its own limits — nothing in it claims the platform cannot be broken into");
  for (const must of [
    ["THE HOST", "the VPS, SSH, the kernel and the Docker daemon are outside this suite"],
    ["THE SUPPLY CHAIN", "node_modules is trusted at install time"],
    ["STOLEN SESSION TOKEN", "a stolen token works until it expires or the account is stopped"],
    ["NO INDEPENDENT PENETRATION TEST", "the one item no amount of code closes: it is a purchase"],
    ["LOGS ARE NOT SHIPPED", "an attacker with host access can edit them"],
    ["TWO CONTAINERS ON DIFFERENT HOSTS", "rate limits are shared across one host, not across two"],
    ["MULTI-FACTOR AUTHENTICATION IS AVAILABLE AND NOT COMPULSORY", "built and enrolled per account; making it mandatory is the director's call"],
    ["THE SECOND FACTOR IS TOTP, WHICH CAN BE PHISHED", "WebAuthn is the better answer and is not built"],
    ["CLIENT-PORTAL FIELD STRIPPING IS A DENYLIST", "the shape will leak the next field somebody adds"],
  ]) ok(new RegExp(must[0]).test(self), `and names it: ${must[1]}`);
}

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
