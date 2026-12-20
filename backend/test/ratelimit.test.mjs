/**
 * TOO MANY REQUESTS IS AN INSTRUCTION, AND THESE ARE THE TESTS THAT SAY SO.
 *
 * WHAT HAPPENED, BECAUSE THE TESTS SHOULD RECORD IT. Find a Tender and
 * Contracts Finder both began answering 429 in a hundredth of a second with an
 * empty body. Nothing was wrong with either URL: the operator script asked
 * every source once during the source check and then again during the sweep,
 * those are separate node processes, and the five-second spacing lived in a Map
 * that dies with the process. Twelve pages of a deep window, six named
 * notices, two portals, doubled, three times in an hour.
 *
 * A watcher that cannot take "wait" for an answer will be refused service, and
 * the refusal looked exactly like a broken source — which is the expensive
 * part, because it sends the reader to fix a file that was correct.
 *
 * These tests run against a temporary data directory. The one in the
 * repository holds real queued signals and a test has written into it before.
 */
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "etablix-ratelimit-"));
process.env.ETABLIX_DATA_DIR = TMP;      // BEFORE the import: read at load time

/*
 * A REAL SERVER ON THE LOOPBACK, NOT A MOCKED fetch().
 *
 * These cases used to replace globalThis.fetch with a map of paths to canned
 * replies. That stopped working the day the fetcher started pinning its
 * socket to the address it had checked, because pinning means node:http and
 * node:https rather than fetch() — and a test that mocks the wrong seam does
 * not fail honestly, it fails with ENOTFOUND on a hostname nobody meant to
 * resolve.
 *
 * It is replaced with an actual HTTP server on 127.0.0.1. That is a better
 * test of a fetcher by some distance: real status lines, real Retry-After
 * headers, a real robots.txt over a real socket, and the request count comes
 * from the server having been asked rather than from a counter in the mock.
 *
 * The address guard is opened on the ENVIRONMENT rather than by calling
 * allowPrivateHostsForTests(), because two cases below re-import the module
 * with a cache-busting query to get a fresh instance and a function call
 * cannot reach an instance that does not exist yet. The variable is read at
 * module init, so every instance gets it, and it is ignored when
 * NODE_ENV=production.
 */
/*
 * AND NODE_ENV, for the same reason. The fetcher ignores the variable above
 * when NODE_ENV=production — deliberately, so that an env file copied from
 * staging cannot disable an SSRF guard on a live box. run-all.sh pins
 * NODE_ENV=test for the whole suite, but this file is also run on its own
 * during development, and on a production server a bare `node
 * ratelimit.test.mjs` would otherwise fail for a reason that has nothing to
 * do with rate limiting. A test process is not production; saying so here
 * makes the file honest standalone.
 */
if (process.env.NODE_ENV === "production") process.env.NODE_ENV = "test";
process.env.ETABLIX_ALLOW_PRIVATE_FETCH = "1";

const F = await import("../lib/signals/fetch.js");
const HOSTS = path.join(TMP, "signals-hosts.json");

let pass = 0, fail = 0;
const ok = (cond, what, saw) => {
  if (cond) { pass++; console.log(`  ✓ ${what}`); }
  else { fail++; console.log(`  ✗ ${what}${saw !== undefined ? `\n      saw: ${saw}` : ""}`); }
};

/** A stub that counts, so "no request was made" is provable rather than hoped. */
let calls = [];
let routes = {};
const servers = [];

/**
 * ONE LISTENER PER CASE, BECAUSE THE HOST IS THE KEY.
 *
 * The backoff is recorded against the host, and strikes double on a second
 * refusal. The mocked version used a different invented hostname per case —
 * limiter.test, noheader.test, busy.test, recovers.test — to keep those
 * strike counts apart. A real server needs the same separation, and the host
 * key here is 127.0.0.1:<port>, so each case gets its own port.
 */
async function listen() {
  const server = http.createServer((rq, rs) => {
    calls.push(rq.url);
    const key = Object.keys(routes).find((k) => rq.url.startsWith(k));
    const r = key ? routes[key] : { status: 404, body: "" };
    rs.writeHead(r.status, { "content-type": "text/plain", ...(r.headers || {}) });
    rs.end(r.body || "");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  servers.push(server);
  const host = `127.0.0.1:${server.address().port}`;
  return { host, origin: `http://${host}` };
}

function serve(map) {
  calls = [];
  routes = map;
}

const A = await listen();
const B = await listen();
const C = await listen();
const D = await listen();

console.log("\n=== Retry-After is read in both the forms a server may use ===\n");
{
  ok(F.retryAfterMs("60") === 60_000, "a count of seconds");
  ok(F.retryAfterMs("0") === 0, "and zero, which means now");
  const soon = new Date(Date.now() + 120_000).toUTCString();
  const got = F.retryAfterMs(soon);
  ok(got > 110_000 && got <= 120_000, "an HTTP date", got);
  ok(F.retryAfterMs(new Date(Date.now() - 60_000).toUTCString()) === 0,
     "a date in the past asks for no wait at all");
  ok(F.retryAfterMs("nonsense") === null, "and anything else is not honoured");
  ok(F.retryAfterMs(null) === null, "nor is a missing header");
  // A header asking for a week is not a reason to stop watching for a week.
  ok(F.retryAfterMs("999999999") === 6 * 3600_000, "an absurd request is capped at six hours",
     F.retryAfterMs("999999999"));
}

console.log("\n=== a 429 puts the host away, and says until when ===\n");
{
  F.resetFetchState();
  serve({
    "/robots.txt": { status: 200, body: "User-agent: *\nAllow: /\n" },
    "/api/thing": { status: 429, body: "", headers: { "retry-after": "60" } },
  });

  const res = await F.politeFetch(A.origin + "/api/thing");
  ok(res.ok === false, "the request did not succeed");
  ok(res.cooling === true, "and it is reported as cooling, not as a broken source", JSON.stringify(res.reason));
  ok(/Retry-After/.test(res.reason), "the reason says the server asked for it", res.reason);
  ok(res.until > Date.now(), "and carries the time it clears");

  ok(fs.existsSync(HOSTS), "the backoff is written to the data volume, where the next process can read it");
  const saved = JSON.parse(fs.readFileSync(HOSTS, "utf8"));
  ok(saved[A.host] && saved[A.host].until > Date.now(), "keyed by host", JSON.stringify(saved));
  ok(saved[A.host].strikes === 1, "with a strike recorded, so a second refusal waits longer");

  // THE WHOLE POINT: the next approach must cost nothing at all.
  const before = calls.length;
  const again = await F.politeFetch(A.origin + "/api/thing");
  ok(again.cooling === true, "a cooling host is refused locally");
  ok(calls.length === before, "and NO request is made — not even robots.txt", `${calls.length - before} made`);
  ok(F.coolingUntil(A.host) > Date.now(), "and the cooldown is readable for a report");
}

console.log("\n=== without Retry-After it backs off on its own, and doubles ===\n");
{
  F.resetFetchState();
  serve({
    "/robots.txt": { status: 200, body: "User-agent: *\nAllow: /\n" },
    "/x": { status: 429, body: "" },
  });
  const first = await F.politeFetch(B.origin + "/x");
  const mins = Math.round((first.until - Date.now()) / 60_000);
  ok(mins >= 14 && mins <= 15, "a first refusal waits a quarter of an hour", `${mins} min`);

  // Forget only the cooldown, keeping the strike, which is what a later run
  // sees once the clock has run down.
  const all = JSON.parse(fs.readFileSync(HOSTS, "utf8"));
  all[B.host].until = 0;
  fs.writeFileSync(HOSTS, JSON.stringify(all));
  F.resetFetchState.length;                     // no-op: keep the file, drop nothing
  const F2 = await import(`../lib/signals/fetch.js?v=${Date.now()}`);
  const second = await F2.politeFetch(B.origin + "/x");
  const mins2 = Math.round((second.until - Date.now()) / 60_000);
  ok(mins2 >= 29 && mins2 <= 30, "and a second doubles it", `${mins2} min`);
}

console.log("\n=== 503 is treated the same, because \"later\" deserves the courtesy ===\n");
{
  F.resetFetchState();
  serve({
    "/robots.txt": { status: 200, body: "User-agent: *\nAllow: /\n" },
    "/y": { status: 503, body: "" },
  });
  const res = await F.politeFetch(C.origin + "/y");
  ok(res.cooling === true, "a 503 also backs off", JSON.stringify(res.reason));
}

console.log("\n=== a good answer clears the record ===\n");
{
  F.resetFetchState();
  serve({
    "/robots.txt": { status: 200, body: "User-agent: *\nAllow: /\n" },
    "/z": { status: 429, body: "" },
  });
  await F.politeFetch(D.origin + "/z");
  ok(F.coolingUntil(D.host) > 0, "it is cooling after the refusal");

  // The clock runs down, and this time the host answers.
  const all = JSON.parse(fs.readFileSync(HOSTS, "utf8"));
  all[D.host].until = 0;
  fs.writeFileSync(HOSTS, JSON.stringify(all));
  const F3 = await import(`../lib/signals/fetch.js?v=${Date.now()}-b`);
  serve({
    "/robots.txt": { status: 200, body: "User-agent: *\nAllow: /\n" },
    "/z": { status: 200, body: '{"releases":[]}' },
  });
  const good = await F3.politeFetch(D.origin + "/z");
  ok(good.ok === true, "then it answers", JSON.stringify(good.reason || good.status));
  const after = JSON.parse(fs.readFileSync(HOSTS, "utf8"));
  ok(Number(after[D.host].strikes || 0) === 0,
     "and the strikes are forgotten, so one bad afternoon does not compound for a week",
     JSON.stringify(after[D.host]));
}

console.log("\n=== and it wrote nothing into the repository's own data directory ===\n");
{
  // A test has done this before, and four fixture rows ended up in the dev
  // store. The temporary directory is the whole safety of this file.
  const repoHosts = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "data", "signals-hosts.json");
  ok(!fs.existsSync(repoHosts), "no throttle file in backend/data", repoHosts);
  ok(fs.existsSync(HOSTS) && HOSTS.startsWith(os.tmpdir()), "it all went to a temporary directory", HOSTS);
}

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n=== ${pass} passed, ${fail} failed ===\n`);
process.exit(fail ? 1 : 0);
