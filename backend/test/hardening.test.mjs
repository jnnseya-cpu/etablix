/**
 * THE SECURITY FIXES, LOCKED SO THEY CANNOT QUIETLY COME UNDONE.
 *
 *   node backend/test/hardening.test.mjs
 *
 * security.test.mjs is the CONTROL INVENTORY — what exists, and the residual
 * risk named honestly. This file is narrower and meaner: one assertion per
 * defect found in the review of 12 December 2026, written so that the specific
 * mistake fails the build if anybody makes it again.
 *
 * EVERY ONE OF THESE WAS REAL CODE IN THIS REPOSITORY. They are not
 * hypotheticals and they are not a checklist copied from a guide, which is why
 * each assertion names what was there before. A test that says "rate limiting
 * is present" passes against the broken version; a test that says "the client
 * address is never read off the leftmost X-Forwarded-For" does not.
 *
 * BEHAVIOUR WHERE POSSIBLE, SOURCE ONLY WHERE NOT. Reading a file and
 * asserting on its text is a weak test — it passes against code that spells
 * the right thing and does the wrong one. It is used here only for the
 * container user, the redirect construction and the route wiring, where there
 * is no function to call.
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

/**
 * SOURCE WITH THE COMMENTS TAKEN OUT.
 *
 * Every assertion below that scans a file has to read the CODE, not the prose
 * explaining it. This repository has already shipped five guards that failed
 * on their own explanatory comments — a deploy test that demanded a flag
 * appearing inside a comment, a brand check that tripped on the sentence
 * describing the thing it forbids — and this file was the sixth within a
 * minute of being written: the note recording that ratelimit.js used to read
 * X-Forwarded-For contains the words "x-forwarded-for" and "TRUST_PROXY", so
 * the test that forbids them failed against the fixed file.
 *
 * Test behaviour, not vocabulary. Where only the text can be read, read the
 * text with the commentary removed.
 */
const code = (p) => read(p)
  .replace(/\/\*[\s\S]*?\*\//g, " ")
  .replace(/^[ \t]*\/\/.*$/gm, " ");
let pass = 0, fail = 0;
const ok = (c, m, saw) => {
  if (c) { pass++; console.log(`  ✓ ${m}`); }
  else { fail++; console.log(`  ✗ ${m}${saw !== undefined ? `\n      saw: ${String(saw).slice(0, 300)}` : ""}`); }
};

console.log("\n=== the client address is not a header anybody can send ===\n");
{
  /*
   * WHAT WAS THERE. Both the limiter and the login route did this:
   *
   *   process.env.TRUST_PROXY === "1"
   *     ? String(req.headers["x-forwarded-for"]).split(",")[0].trim()
   *     : ""
   *
   * The LEFTMOST value of X-Forwarded-For is whatever the client sent — a
   * proxy APPENDS the address it saw. So one request per invented address
   * defeated every limit in the platform, the login failure counter included,
   * and the comment above it read "a header anyone can send is not an
   * identity". It was latent: TRUST_PROXY is set nowhere in the repository.
   * It was also armed, because that is the variable the comment invited an
   * operator to set the moment the site went behind a proxy.
   */
  const limiter = code("backend/lib/ratelimit.js");
  const login = code("backend/routes/auth.js");
  for (const [name, src] of [["lib/ratelimit.js", limiter], ["routes/auth.js", login]]) {
    ok(!/x-forwarded-for/i.test(src),
       `${name} does not read X-Forwarded-For by hand — req.ip resolves it through the one 'trust proxy' setting in app.js`);
    ok(!/TRUST_PROXY/.test(src),
       `${name} has no TRUST_PROXY switch, so there is nothing to set that turns a limit off`);
  }
  ok(/app\.set\("trust proxy", 1\)/.test(code("backend/app.js")),
     "and app.js still declares the one hop it is behind, which is what makes req.ip correct");

  const { clientAddress } = await import("../lib/ratelimit.js");
  ok(clientAddress({ ip: "203.0.113.9", headers: { "x-forwarded-for": "1.2.3.4" } }) === "203.0.113.9",
     "clientAddress IGNORES a forged X-Forwarded-For and returns req.ip");
  ok(clientAddress({ headers: {} }) === "unknown", "and falls back to a constant rather than to a header");
}

console.log("\n=== the limiter cannot be made into the leak it exists to stop ===\n");
{
  const { hit, activeBuckets } = await import("../lib/ratelimit.js");
  /*
   * WHAT WAS THERE. sweep() deleted buckets whose window had closed, which
   * does nothing at all in the case that matters: fill the map with live
   * buckets inside one fifteen-minute window and there is nothing expired to
   * delete. The map grew without limit, and because `size > MAX_KEYS` stayed
   * true, every later request paid for a full scan of it.
   */
  /*
   * KEY LENGTH FIRST, while the map is still empty and nothing is evicted.
   * Two keys of the same length sharing their first two hundred characters
   * must land in ONE bucket, which is only true if the key was truncated.
   */
  const a = "p".repeat(250) + "AAA";
  const b = "p".repeat(250) + "BBB";
  const before = activeBuckets();
  hit({ windowMs: 15 * 60_000, max: 99, key: a });
  hit({ windowMs: 15 * 60_000, max: 99, key: b });
  ok(activeBuckets() - before === 1,
     "two 253-character keys sharing a 200-character prefix share one bucket — the key is truncated, so an attacker cannot store a 200 kB map key by sending a 200 kB email address",
     activeBuckets() - before);

  for (let i = 0; i < 25000; i++) hit({ windowMs: 15 * 60_000, max: 5, key: `flood:${i}` });
  const held = activeBuckets();
  ok(held <= 20000,
     `25,000 live keys inside one window leave ${held} buckets, not 25,000 — sweeping only the EXPIRED did nothing here, because nothing had expired`,
     held);

  /*
   * AND THE EVICTION MUST NOT COST MORE THAN THE BUG. The first version
   * sorted every entry by resetAt to pick the victim, so every request at the
   * cap paid for an O(n log n) sort of twenty thousand entries — 1.2 ms each,
   * measured. That is a worse CPU denial of service than the unbounded map it
   * replaced. A Map iterates in insertion order and every bucket in one
   * limiter shares a window, so the front IS the soonest to reset.
   */
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < 5000; i++) hit({ windowMs: 15 * 60_000, max: 5, key: `after:${i}` });
  const perRequest = Number(process.hrtime.bigint() - t0) / 1e6 / 5000;
  ok(perRequest < 0.05,
     `and a request at the cap costs ${perRequest.toFixed(4)} ms, not the 1.2 ms an O(n log n) sort cost`,
     `${perRequest.toFixed(4)} ms`);
  ok(!/\.sort\(/.test(code("backend/lib/ratelimit.js")),
     "there is no sort on the eviction path at all");
}

console.log("\n=== an email address has a maximum length ===\n");
{
  /*
   * WHAT WAS THERE. /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/ with no length bound, and
   * the login limiter keys its failure counter on the address. A
   * two-hundred-kilobyte "address" was a two-hundred-kilobyte Map key at the
   * cost of one request, so the component meant to stop a flood was the thing
   * the flood consumed.
   */
  const { isEmail, MAX_EMAIL_CHARS, validateLogin } = await import("../../shared/validation.js");
  ok(MAX_EMAIL_CHARS === 254, "the bound is RFC 5321's 254 octets for a forward path", MAX_EMAIL_CHARS);
  ok(isEmail("justin@etablix.com"), "an ordinary address is accepted");
  ok(!isEmail("a".repeat(250) + "@etablix.com"), "a 262-character address is refused");
  const v = validateLogin({ email: "a".repeat(300) + "@x.co", password: "aaaaaaaa" });
  ok(!v.ok, "and the login validator refuses it before anything counts it");
}

console.log("\n=== the fetcher will not walk a request into the private network ===\n");
{
  /*
   * WHAT WAS THERE. Two routes in, and the second was not obvious.
   *
   *   1. PAGINATION. sweep() reads links.next out of the JSON a source just
   *      returned and fetches it, so the BODY chose the next URL. A source
   *      that is compromised, or served over plain http and tampered with in
   *      transit, answers {"links":{"next":"http://169.254.169.254/..."}} and
   *      the process fetches the cloud instance metadata — then parses it into
   *      the reading queue, where a person can read it.
   *   2. REDIRECTS. redirect: "follow" let Node chase a 302 anywhere, so even
   *      an untouched source could walk the request to 127.0.0.1.
   */
  const F = await import("../lib/signals/fetch.js");
  F.requirePublicHosts();
  const targets = [
    ["http://169.254.169.254/latest/meta-data/iam/security-credentials/", "AWS instance metadata"],
    ["http://metadata.google.internal/computeMetadata/v1/", "Google metadata, by name"],
    ["http://127.0.0.1:3000/api/health/detail", "this application's own admin view"],
    ["http://localhost/api", "loopback by name"],
    ["http://[::1]/", "loopback over IPv6"],
    ["http://[::ffff:127.0.0.1]/", "loopback as an IPv4-mapped IPv6 address"],
    ["http://[::ffff:7f00:1]/", "the same address in the hex form a URL parser normalises it to"],
    ["http://10.0.0.5/admin", "RFC1918 10/8"],
    ["http://192.168.1.1/", "RFC1918 192.168/16"],
    ["http://172.16.4.4/", "RFC1918 172.16/12"],
    ["http://100.64.0.1/", "carrier NAT"],
    ["file:///etc/passwd", "a local file"],
    ["gopher://x/", "a scheme that is not the web"],
    ["http://user:pw@example.com/", "credentials smuggled into the url"],
    ["http://example.com:6379/", "Redis on a public host"],
  ];
  for (const [url, what] of targets) {
    ok(Boolean(await F.refuseUrl(url)), `refused: ${what}`, url);
  }
  /*
   * A GUARD THAT REFUSES EVERYTHING IS NOT A GUARD, so something public has to
   * be allowed through. Checked against a LITERAL public address rather than a
   * hostname: checkUrl short-circuits a literal and never calls the resolver,
   * so this asserts the guard's judgement without also asserting that the
   * machine running the tests has working DNS. The first version used a real
   * source URL, which made a unit test depend on egress — and the test gate
   * runs on a server whose egress is not this one's.
   */
  ok((await F.refuseUrl("https://1.1.1.1/anything")) === null,
     "AND A PUBLIC ADDRESS IS STILL ALLOWED — a guard that refuses everything is not a guard");

  const r = await F.politeFetch("http://169.254.169.254/latest/meta-data/");
  ok(r.ok === false && r.refused === true,
     "politeFetch refuses before robots.txt, before the host cooldown, and before any socket is opened",
     JSON.stringify(r));

  const src = code("backend/lib/signals/fetch.js");
  ok(!/\bawait fetch\(/.test(src) && !/redirect:\s*"follow"/.test(src),
     'the fetcher does not use fetch() at all — redirect: "follow" checked the address once and then went wherever it was sent, and fetch() cannot pin a socket to the address that was checked');
  ok(/checkUrl\(next\)/.test(src) && /address: pin\.address/.test(src),
     "every redirect hop is resolved again, checked again, and the socket for it pinned to that answer");
  ok(/MAX_ROBOTS_BYTES/.test(src) && /slice\(0, MAX_ROBOTS_BYTES\)/.test(src),
     "robots.txt is read with a ceiling — it was an unbounded res.text(), and it is the one request made to a host nobody has vetted");

  /*
   * DNS REBINDING, WHICH THE FIRST VERSION OF THIS GUARD LEFT OPEN AND SAID
   * SO. checkUrl resolved the name and fetch() resolved it again, so a host
   * whose authoritative DNS an attacker controls could answer public for the
   * check and private for the connection. The note said Node's fetch cannot
   * pin the socket — true of fetch, untrue of Node.
   */
  ok(/lookup: \(hostname, opts, cb\)/.test(src) && /new mod\.Agent\(/.test(src),
     "the request goes through an Agent with a custom lookup, so what WE resolved is where the socket goes");
  const chosen = await F.checkUrl("https://1.1.1.1/anything");
  ok(chosen.refused === null && chosen.address === "1.1.1.1" && chosen.family === 4,
     `checkUrl returns the address it validated, which is what gets pinned (${chosen.address})`, JSON.stringify(chosen));
  ok(/accept-encoding": "identity"/.test(src),
     "and it asks for identity rather than brotli, which takes Node's Brotli decoder off the path that reads twenty-five sites this business does not control");
  ok(/maxOutputLength: maxBytes/.test(src),
     "a server that compresses anyway is decompressed with a bounded output, so a decompression bomb cannot expand past the ceiling");

  // THE SEAM CANNOT BE OPENED IN PRODUCTION, IN EITHER FORM.
  const was = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  let threw = false;
  try { F.allowPrivateHostsForTests(); } catch { threw = true; }
  process.env.NODE_ENV = was;
  ok(threw, "allowPrivateHostsForTests() THROWS under NODE_ENV=production, so it cannot be reached for in a live path");
  ok(/ETABLIX_ALLOW_PRIVATE_FETCH=1 is set and is being IGNORED/.test(src),
     "and the environment form is ignored in production with a loud warning, rather than failing the boot");
  F.requirePublicHosts();
}

console.log("\n=== api keys are not stored in the clear ===\n");
{
  /*
   * WHAT WAS THERE. `collection("apiKeys").find((k) => k.key === raw)`. Every
   * live key for every workspace sat in plain text in the row table, so it sat
   * in every backup of it and in every VACUUM INTO copy. The minting response
   * even said "it is stored for matching" — true, and the problem.
   * credentials.js already encrypts provider secrets at rest for exactly this
   * reason; the keys that open this platform's own API were the ones left out.
   */
  const { matchApiKey, hashApiKey, apiKeyPreview, plaintextApiKeys } = await import("../lib/veryx.js");
  const live = { id: "h", keyHash: hashApiKey("vx_live_aaa"), keyPrefix: "vx_live_aa", scopes: [] };
  const legacy = { id: "l", key: "vx_test_demo_2f8a1c9e77b34d5f", scopes: [] };
  const revoked = { id: "r", keyHash: hashApiKey("vx_live_bbb"), revoked: true, scopes: [] };
  const rows = [live, legacy, revoked];
  ok(matchApiKey(rows, "vx_live_aaa")?.id === "h", "a hashed key matches");
  ok(matchApiKey(rows, "vx_live_zzz") === null, "a wrong key does not");
  ok(matchApiKey(rows, "vx_live_bbb") === null, "a revoked key does not, whatever its scopes say");
  ok(matchApiKey(rows, "") === null && matchApiKey(rows, undefined) === null && matchApiKey(rows, null) === null,
     "and a missing credential is not a match for a row with no key");
  ok(matchApiKey(rows, "vx_test_demo_2f8a1c9e77b34d5f")?.id === "l",
     "A KEY MINTED BEFORE THIS CHANGE STILL WORKS — a deploy that locks an installation out of its own API is not a security improvement");
  ok(plaintextApiKeys(rows) === 1, "and the rows still held in the clear are counted so they can be rotated", plaintextApiKeys(rows));
  ok(apiKeyPreview(live) === "vx_live_aa…", "the console shows a prefix, because a hash tells somebody nothing about which key a row is");

  const mint = code("backend/routes/veryx.js");
  ok(/keyHash: hashApiKey\(key\)/.test(mint) && /keyPrefix: key\.slice\(0, 11\)/.test(mint),
     "minting stores the hash and the prefix");
  ok(!/insert\("apiKeys", \{\s*id: newId\(\), key,/.test(mint),
     "and does not store the key itself");
  ok(!/k\.key === raw/.test(code("backend/routes/veryx-public.js")),
     "the public API no longer compares a key with === , which leaks the length of the match");
}

console.log("\n=== a 500 does not describe the inside of the application ===\n");
{
  /*
   * WHAT WAS THERE. res.status(err.status || 500).json({ error: err.message })
   * for every status. A 400 a route raises on purpose has a sentence written
   * for the caller; an unexpected 500 has whatever Node put there — a
   * filesystem path, a SQLite message naming a column, the text of a failed
   * provider call. That is a free map of the application, handed to anybody
   * who can make it throw.
   */
  const src = code("backend/app.js");
  ok(/const chosen = Number\.isInteger\(status\) && status >= 400 && status < 500/.test(src),
     "a status a route CHOSE is told apart from one it did not");
  ok(/chosen \? \(err\.message \|\| "That request could not be accepted\."\) : "Internal error\."/.test(src),
     "a 4xx keeps the sentence somebody wrote; anything 500 or above gets one fixed line, and the real error goes to the log and the alert");
  ok(!/res\.status\(err\.status \|\| 500\)\.json\(\{ error: err\.message/.test(src),
     "and the old form is gone");
}

console.log("\n=== a redirect goes to the configured host, never the request's ===\n");
{
  /*
   * WHAT WAS THERE. `${newProto || proto}://${newHost || hostHeader}${target}`.
   * newHost is only set when the Host header matched "www." + the configured
   * host, so it is checked — but the FALLBACK was the raw header, and the
   * fallback ran whenever only the scheme was changing. A request with
   * Host: evil.example and X-Forwarded-Proto: http was answered with
   *   301 Location: https://evil.example/<whatever path was asked for>
   * which is an open redirect wearing this site's address.
   */
  const src = code("backend/lib/canonical-url.js");
  ok(/\$\{newHost \|\| host\}/.test(src),
     "the absolute Location falls back to the host from SITE_URL");
  ok(!/\$\{newHost \|\| hostHeader\}/.test(src),
     "and never to the Host header the request arrived with");
}

console.log("\n=== the container is not root, and the uploads behind it are limited ===\n");
{
  /*
   * WHAT WAS THERE. No USER line, so the image ran as uid 0. This process
   * parses PDFs, spreadsheets and Word files that arrive from public forms and
   * fetches twenty-five external sites — the two places somebody else's data
   * meets a parser. As root, getting code to run inside the container is very
   * nearly the same as owning it: every file in the image is writable,
   * including the application's own source and the mounted data volume.
   */
  const docker = read("Dockerfile");
  ok(/^USER node$/m.test(docker), "the image drops to the unprivileged node user");
  ok(docker.indexOf("USER node") < docker.indexOf('CMD ["node"'), "before the process starts");
  ok(/chown -R node:node/.test(docker), "and the data directory is owned by it, so the store can still be written");

  /*
   * WHAT WAS THERE. Three upload routes behind a portal token and nothing
   * else. acceptDocuments takes twenty files at twenty-five megabytes, so one
   * request is half a gigabyte written to the data volume, and nothing limited
   * how many requests. A full disk stops the SQLite store, which stops
   * everything.
   */
  const sub = read("backend/routes/subcontractors.js");
  ok(/const portalUploadGate = \[/.test(sub), "the portal upload routes have a gate");
  for (const route of ['"/pqq/:token"', '"/portal/:token/engagements/:eid/quote"', '"/portal/:token/applications"']) {
    const line = sub.split("\n").find((l) => l.includes(`router.post(${route}`));
    ok(Boolean(line) && line.includes("...portalUploadGate") && line.indexOf("...portalUploadGate") < line.indexOf("acceptDocuments"),
       `${route} is limited BEFORE multer writes anything to disk`, line);
  }
  ok(/keyOf: \(req\) => String\(req\.params\.token/.test(sub),
     "counted per link first, so several suppliers behind one corporate proxy do not share an allowance");
}

console.log("\n=== the anti-bot check cannot be turned into the attack ===\n");
{
  /*
   * WHAT WAS THERE. A spent-nonce Map with a two-hour retention and a sweeper
   * that removed only the expired, and nothing bounded it. The proof-of-work
   * is twelve bits — microseconds — so entries could be added about as fast as
   * connections could be opened, and for two hours none were removable. The
   * replay defence was a memory leak with a tap on it. GET /api/human-check
   * had no rate limit of any kind.
   */
  const hc = code("backend/lib/humancheck.js");
  ok(/const MAX_NONCES =/.test(hc), "the spent-nonce map has a ceiling");
  ok(/if \(usedNonces\.size >= MAX_NONCES\) sweepNonces\(\);/.test(hc),
     "which is enforced when a nonce is spent, not only on a ten-minute timer");
  ok(/crypto\.timingSafeEqual\(want, got\)/.test(hc),
     "and the challenge signature is compared the way the webhook signature is — one file comparing an HMAC with === and the other not is how the wrong habit spreads");
  const app = code("backend/app.js");
  const line = app.split("\n").findIndex((l) => l.includes('app.get("/api/human-check"'));
  ok(line >= 0 && app.split("\n").slice(line, line + 4).join(" ").includes('name: "human-check"'),
     "and the challenge endpoint itself is rate-limited — it was the one unauthenticated route with no limit at all");
}

console.log("\n=== a url from a feed is not a url this page will dial ===\n");
{
  /*
   * WHAT WAS THERE. href="${esc(s.url)}". esc() keeps a feed's string inside
   * the attribute and says nothing about what the attribute MEANS:
   * href="javascript:..." is perfectly well escaped. The Content-Security
   * Policy blocks it today, which is why this is the second lock and not the
   * first — and the first is a header a future change could loosen without
   * anybody connecting the two.
   */
  for (const f of ["frontend/internal/js/signals-page.js", "frontend/internal/js/reach-page.js", "frontend/internal/js/commercial.js"]) {
    const src = read(f);
    ok(/const safeUrl =/.test(src), `${path.basename(f)} defines safeUrl`);
    const hrefs = [...src.matchAll(/href="\$\{([^}]*)/g)].map((m) => m[1]);
    const bare = hrefs.filter((h) => /\besc\(/.test(h) && !/safeUrl\(/.test(h));
    ok(bare.length === 0, `${path.basename(f)}: every data-driven href is scheme-checked, not merely escaped`, bare.join(" | "));
  }
  ok(/script-src 'self'/.test(code("backend/lib/securityheaders.js"))
     && !/unsafe-inline[^;]*script/.test(code("backend/lib/securityheaders.js")),
     "and the policy that blocks it first is still script-src 'self' with no unsafe-inline");
}

console.log("\n=== a link carries a credential that cannot call the api ===\n");
{
  /*
   * WHAT WAS THERE. A browser sends no Authorization header when a person
   * clicks a link, so a file download, a document render and an email preview
   * took the token from the query string — and the token they were handed was
   * the SESSION token: a full twelve-hour credential for the whole API, placed
   * in a URL, where it reaches proxy logs, browser history and bookmarks.
   */
  const { issueToken, issueViewToken, verifyToken } = await import("../lib/auth.js");
  const u = { id: "u1", email: "a@b.co", name: "A", role: "admin" };
  const session = issueToken(u);
  const view = issueViewToken(u);
  ok(verifyToken(session).typ === "session" && verifyToken(view).typ === "view",
     "a session token and a view token are different kinds of thing, and say so");
  const life = Math.round((verifyToken(view).exp - Date.now()) / 60_000);
  ok(life > 0 && life <= 20, `a view token lasts ${life} minutes, not twelve hours`, life);

  const mw = code("backend/middleware/auth.js");
  ok(/payload\.typ === "view"[\s\S]{0,200}401/.test(mw),
     "A VIEW TOKEN IS REFUSED BY THE API. Without this, one lifted out of a proxy log is a bearer token");
  ok(/if \(payload\.typ !== "view"\) return null;/.test(mw),
     "AND A SESSION TOKEN IS REFUSED IN A QUERY STRING — accepting one 'for convenience' leaves the footgun loaded for whoever writes the next link");

  // And no page puts the session token in a URL any more.
  for (const f of ["frontend/internal/js/app.js", "frontend/internal/js/clients.js", "frontend/internal/js/commercial.js"]) {
    const src = read(f);
    ok(!/token=\$\{encodeURIComponent\(token\)\}/.test(src),
       `${path.basename(f)} does not put the session token in a URL`);
    ok(/viewToken\(\)/.test(src), `${path.basename(f)} builds its links from a view token instead`);
  }
}

console.log("\n=== a restart does not forgive thirty wrong passwords ===\n");
{
  /*
   * WHAT WAS THERE. The login failure counter lived in a Map. Thirty wrong
   * passwords, a deploy, and the allowance was full again — and this platform
   * auto-deploys, and the process exits on an uncaught exception by design, so
   * the counter was cleared on a schedule AND by anything that could make the
   * server throw. The same Map is also why a second instance doubled the limit.
   */
  const login = code("backend/routes/auth.js");
  ok(/durableHit\(/.test(login) && !/\bhit\(\{/.test(login),
     "the login route counts failures through the durable counter, not the in-memory one");
  const rl = code("backend/lib/ratelimit.js");
  ok(/collection\(DURABLE\)/.test(rl) && /insert\(DURABLE/.test(rl),
     "which keeps them in the store — SQLite with WAL on the data volume, so they survive a restart and are shared by every process on the host");
  ok(/loginFailures: \d+/.test(code("backend/lib/store.js")),
     "AND THE TABLE IS CAPPED. An unbounded table of attacker-chosen keys is the fault this move was fixing, written to disk this time");
  ok(/pruneDurable/.test(rl), "and pruned whenever it is read, so the cap is the backstop rather than the mechanism");
}

console.log("\n=== keys minted before they were hashed were migrated, not left ===\n");
{
  /*
   * WHAT WAS WRITTEN DOWN, AND IT WAS WRONG. "Existing rows are still accepted
   * on their plaintext value... They are closed by rotating each one, which no
   * code can do on the holder's behalf." Rotation is what you need when you
   * cannot produce the hash — and the hash of a key you are holding in plain
   * text is one line of SHA-256. Hashing it in place leaves the key WORKING.
   */
  const { migrateApiKeys, matchApiKey, plaintextApiKeys } = await import("../lib/veryx.js");
  const rows = [{ id: "old", key: "vx_live_plaintext_abc", scopes: [] }];
  const store = { collection: () => rows, update: (n, id, patch) => Object.assign(rows.find((r) => r.id === id), patch) };
  ok(migrateApiKeys(store) === 1, "a plaintext row is migrated");
  ok(plaintextApiKeys(rows) === 0, "and is no longer held in the clear");
  ok(!("key" in JSON.parse(JSON.stringify(rows[0]))), "the plaintext does not survive a persist round-trip");
  ok(matchApiKey(rows, "vx_live_plaintext_abc")?.id === "old",
     "AND THE SAME KEY STILL WORKS — nobody is told anything, nothing is reissued, and no integration has to be chased down");
  ok(migrateApiKeys(store) === 0, "running it again does nothing");
  ok(/migrateApiKeys\(\{ collection, update \}\)/.test(code("backend/app.js")), "and it runs once at boot");
}

console.log("\n=== the container boundary is more than not-root ===\n");
{
  const dep = read("deploy/deploy.sh");
  for (const [flag, why] of [
    ["--read-only", "the image's own files cannot be rewritten, so a write primitive cannot backdoor the application"],
    ["--cap-drop ALL", "a web server that binds 3000 needs no Linux capability at all"],
    ["no-new-privileges", "so a setuid binary cannot regain what --cap-drop removed"],
    ["--pids-limit", "a fork bomb in a parser cannot take the host with it"],
    ["--tmpfs /tmp", "because --read-only leaves nowhere to write, and noexec so nothing dropped there runs"],
  ]) ok(dep.includes(flag), `${flag} — ${why}`);
  ok((dep.match(/\$HARDENING/g) || []).length >= 2,
     "applied to the candidate AND the live run, in that order — so a flag that stops the app starting blocks the deploy instead of causing an outage");
  ok(/ETABLIX_HARDENING:-1/.test(dep), "with a recorded way to turn it off, because it could not be exercised where it was written");
  ok(/npm audit --omit=dev --audit-level=high/.test(dep) && /REFUSING TO DEPLOY: npm audit/.test(dep),
     "and a new high or critical advisory refuses the deploy — ten sat in this tree until somebody looked");
  ok(/npm ping/.test(dep),
     "while an unreachable registry warns instead of blocking, because refusing to deploy over an offline host is its own outage");
}

console.log("\n=== the dependency fix that would have been a downgrade ===\n");
{
  /*
   * `npm audit fix --force` offered to resolve the high-severity unzipper Zip
   * Slip advisory by installing exceljs@1.7.0 — a DOWNGRADE from 4.4.0, three
   * majors back, and a worse security position than the one it fixes. The
   * advisory is also not reachable: unzipper is required only by exceljs's
   * STREAMING reader, and extract.js uses wb.xlsx.load(buffer), which goes
   * through JSZip. Pinning the transitive versions clears all ten advisories
   * and keeps exceljs where it is.
   *
   * A PIN GOES STALE THE DAY AN ADVISORY RANGE EXTENDS OVER IT, which is the
   * case this list exists to surface rather than absorb. glob was pinned at
   * 14.0.9 on 23 December; on 31 December GHSA-ph72-6qx5-m2gq and
   * GHSA-w4g8-mp59-hhc3 were published against 9.2.0 - 15.0.13, so the pin
   * itself was inside the affected range and the deploy gate had been
   * refusing every five minutes since. Moved to 15.0.20, a major bump of a
   * transitive dependency of exceljs's archiver, which is why the exceljs
   * assertion below and the full suite are the check rather than the audit
   * exit code alone.
   *
   * minimatch is pinned for the same reason and was added the same day:
   * archiver reaches it through two paths at different versions, and only an
   * override reaches both.
   */
  const pkg = JSON.parse(read("package.json"));
  for (const [name, want] of [["unzipper", "0.12.5"], ["qs", "6.17.2"], ["uuid", "11.1.1"],
                              ["glob", "15.0.20"], ["minimatch", "11.0.31"]]) {
    ok(String(pkg.overrides?.[name] || "").includes(want),
       `${name} is pinned past its advisory (${pkg.overrides?.[name] || "absent"})`);
  }
  const lock = JSON.parse(read("package-lock.json"));
  const ver = (n) => Object.entries(lock.packages || {}).find(([k]) => k.endsWith(`node_modules/${n}`))?.[1]?.version;
  ok(ver("exceljs") === "4.4.0",
     `exceljs stayed at 4.4.0 rather than being downgraded to 1.7.0 by the automatic fix (${ver("exceljs")})`);
  ok(/JSZip/.test(read("node_modules/exceljs/lib/xlsx/xlsx.js")),
     "and the load path this application uses is still the JSZip one, which is why the Zip Slip advisory never reached it");
}

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
