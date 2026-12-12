/**
 * The polite fetcher.
 *
 * Everything the watcher reads goes through here, and it is deliberately the
 * only way out. Three rules are enforced in one place rather than remembered
 * in several:
 *
 *   1. robots.txt is read and obeyed, per host, before any other request.
 *   2. One request per host at a time, no faster than the host's own
 *      Crawl-delay, and never faster than MIN_INTERVAL.
 *   3. Conditional requests, so a page that has not changed costs a 304 and
 *      not a download.
 *
 * WHY THIS IS NOT OPTIONAL. A crawler that ignores robots.txt is not a
 * technical shortcut, it is a company deciding that other people's stated
 * wishes do not apply to it — and ETABLIX sells accountability. It is also
 * the fastest way to have the domain blocked by the very organisations the
 * watcher exists to find.
 *
 * No third-party service, no API key, no dependency outside Node.
 */
import { setTimeout as sleep } from "node:timers/promises";
import dns from "node:dns/promises";
import net from "node:net";
import http from "node:http";
import https from "node:https";
import zlib from "node:zlib";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export /**
 * AND THE q VALUES HAVE TO BE RIGHT, WHICH MINE WERE NOT.
 *
 * The first fix added JSON at q=0.9 and left text/html with no q at all —
 * which means q=1.0. So every server that can serve both was being told
 * plainly that HTML was PREFERRED. Contracts Finder had answered with 100
 * OCDS notices an hour earlier; after the "fix" it answered with a web page
 * and parsed to nothing, and TenderNed did the same. A content-negotiation
 * header that lies about what you want is worse than one that offers too
 * little, because it fails quietly and looks like the publisher's fault.
 *
 * JSON first at full weight, the feed types next, HTML below them, and a
 * catch-all at the bottom so a server with nothing else still answers.
 */
const ACCEPT = [
  "application/json",
  "application/rss+xml",
  "application/atom+xml",
  "application/xml;q=0.9",
  "text/xml;q=0.9",
  "text/html;q=0.8",
  "application/xhtml+xml;q=0.8",
  "*/*;q=0.5",
].join(", ");

const UA = "ETABLIX-SignalWatch/1.0 (+https://etablix.com/robots-contact)";
const MIN_INTERVAL = 5000;        // never hit the same host faster than this
const ROBOTS_TTL = 24 * 3600_000;
const MAX_BYTES = 2_000_000;      // a listing page; anything larger is not one
const TIMEOUT_MS = 20_000;
/** robots.txt is a short text file. Anything claiming otherwise is not one. */
const MAX_ROBOTS_BYTES = 128_000;
/** Redirects are followed by hand, so each hop can be checked. */
const MAX_REDIRECTS = 5;

/**
 * THE WATCHER FETCHES URLS IT DID NOT CHOOSE, AND THAT IS THE WHOLE PROBLEM.
 *
 * Two routes in, and the second one is not obvious:
 *
 *   1. PAGINATION. sweep() reads `links.next` out of the JSON a source just
 *      returned and fetches it. The body decides the next URL, so a source
 *      that is compromised, or merely served over plain http and tampered
 *      with in transit, answers {"links":{"next":"http://169.254.169.254/..."}}
 *      and this process fetches the cloud instance metadata — then parses it
 *      into the reading queue, where a person can read it.
 *   2. REDIRECTS. `redirect: "follow"` let Node chase a 302 wherever it
 *      pointed, so even a source nobody has touched could be made to walk
 *      this request to http://127.0.0.1:3000/api/... — a request that arrives
 *      from the machine itself.
 *
 * A fetcher that will go anywhere is a hole punched through the network
 * boundary from outside, and it does not matter that twenty-five feeds are
 * well behaved. So: the scheme, the port and the ADDRESS are checked before
 * every request, and the check runs again on every redirect hop.
 *
 * WHAT THIS DOES NOT CLOSE, stated rather than left to be found. The name is
 * resolved here and resolved again by fetch(), so a DNS answer that changes
 * between the two gets through — classic rebinding. Shutting that properly
 * means pinning the socket to the address that was checked, which Node's
 * fetch does not expose. The remaining exposure is a host whose authoritative
 * DNS is controlled by an attacker AND whose TTL is short enough; the literal
 * addresses, the redirect chain and the metadata endpoints are all closed.
 */
const BLOCKED_PORTS = new Set([22, 23, 25, 110, 143, 445, 3306, 5432, 6379, 9200, 11211, 27017]);

/**
 * THE ONE WAY PAST THE GUARD, AND WHY IT IS NOT AN ENVIRONMENT VARIABLE.
 *
 * The suite stands a real HTTP server up on 127.0.0.1 and points a test feed
 * at it, which is the right way to test a fetcher and is exactly what the
 * guard above refuses. Something has to give.
 *
 * TWO FORMS, ONE PROPERTY. The end-to-end suite drives the sweep through
 * POST /api/signals/sweep, so the fetch happens in the SERVER process and no
 * function the test file calls can reach it — that form has to be an
 * environment variable. The unit tests call politeFetch directly and are
 * better served by a function.
 *
 * WHAT MAKES EITHER SAFE IS NOT WHICH ONE IT IS. The bug this guard shipped
 * alongside was armed by TRUST_PROXY=1 — a switch whose own comment invited
 * an operator to set it, and which silently disabled the login rate limiter
 * when they did. The fault there was not that it was a variable; it was that
 * setting it in production worked. So the property both forms hold is that
 * THEY CANNOT BE ON IN PRODUCTION:
 *
 *   · the function throws, so a developer calling it in a live path finds out
 *     at the moment they try rather than a year later;
 *   · the variable is IGNORED, loudly, because a container that refuses to
 *     boot over a stray env var is an outage, and leaving the guard on is the
 *     safe direction to fail.
 *
 * The scheme and credential checks are never relaxed by either: file:// and
 * user:pass@ have no legitimate use in this fetcher at all.
 */
const PRODUCTION = () => process.env.NODE_ENV === "production";

let privateHostsAllowed = (() => {
  if (process.env.ETABLIX_ALLOW_PRIVATE_FETCH !== "1") return false;
  if (PRODUCTION()) {
    console.warn(
      "[signals] ETABLIX_ALLOW_PRIVATE_FETCH=1 is set and is being IGNORED because NODE_ENV=production. " +
      "The fetcher will not reach loopback, private or link-local addresses on a live installation. Remove it from the environment file."
    );
    return false;
  }
  console.warn("[signals] ETABLIX_ALLOW_PRIVATE_FETCH=1 — the fetcher may reach private addresses. For tests only.");
  return true;
})();

export function allowPrivateHostsForTests() {
  if (PRODUCTION()) {
    throw new Error(
      "allowPrivateHostsForTests() refuses to run in production. The fetcher's address guard is not optional on a live installation."
    );
  }
  privateHostsAllowed = true;
}

/** Put the guard back on, whatever the environment says. */
export function requirePublicHosts() {
  privateHostsAllowed = false;
}

/** Is this a literal address nobody on the public internet can be reached at? */
export function privateAddress(host) {
  const h = String(host || "").replace(/^\[|\]$/g, "");
  if (net.isIPv4(h)) {
    const [a, b] = h.split(".").map(Number);
    if (a === 10 || a === 127 || a === 0) return true;            // private, loopback, "this host"
    if (a === 172 && b >= 16 && b <= 31) return true;             // private
    if (a === 192 && b === 168) return true;                      // private
    if (a === 169 && b === 254) return true;                      // link-local AND 169.254.169.254
    if (a === 100 && b >= 64 && b <= 127) return true;            // carrier NAT
    if (a >= 224) return true;                                    // multicast and reserved
    return false;
  }
  if (net.isIPv6(h)) {
    const x = h.toLowerCase();
    if (x === "::1" || x === "::") return true;
    if (x.startsWith("fe80") || x.startsWith("fc") || x.startsWith("fd")) return true; // link-local, unique-local
    /**
     * AN IPv4 ADDRESS WEARING AN IPv6 COAT, IN BOTH SPELLINGS.
     *
     * ::ffff:127.0.0.1 is the readable one. The URL parser normalises it to
     * ::ffff:7f00:1 — the same address written as two hex groups — and the
     * first version of this check only looked for dotted quads, so the
     * normalised form fell through. It was still refused, because the name
     * then failed to resolve, and being refused for the wrong reason is how a
     * guard passes its own test and misses the next spelling.
     */
    const dotted = x.match(/(\d+\.\d+\.\d+\.\d+)$/);
    if (dotted) return privateAddress(dotted[1]);
    const mapped = x.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (mapped) {
      const hi = parseInt(mapped[1], 16);
      const lo = parseInt(mapped[2], 16);
      return privateAddress(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
    }
    return false;
  }
  return false;
}

/** The hostname with IPv6 brackets removed, which is what net.isIP wants. */
const bare = (hostname) => String(hostname || "").replace(/^\[|\]$/g, "");

/**
 * May this URL be fetched at all? Returns null when it may, else the reason.
 *
 * Called before the first request and again for every redirect target.
 */
export async function checkUrl(url) {
  const no = (refused) => ({ refused, address: null, family: null });
  let u;
  try { u = new URL(url); } catch { return no("not a url"); }
  if (u.protocol !== "https:" && u.protocol !== "http:") return no("unsupported scheme");
  if (u.username || u.password) return no("credentials in the url");
  /*
   * WITH THE SEAM OPEN, NOTHING IS REFUSED — BUT IT IS STILL PINNED.
   *
   * Returning a null address here would have the tests exercise a different
   * code path from production: no agent, no custom lookup, none of the
   * pinning actually run by the thing being tested. So the address is still
   * resolved and still pinned; only the judgement about whether it is
   * acceptable is skipped.
   */
  if (privateHostsAllowed) {
    const lit = bare(u.hostname);
    if (net.isIP(lit)) return { refused: null, address: lit, family: net.isIPv6(lit) ? 6 : 4 };
    try {
      const a = await dns.lookup(u.hostname, { all: true, verbatim: true });
      if (a.length) return { refused: null, address: a[0].address, family: a[0].family === 6 ? 6 : 4 };
    } catch { /* an unresolvable name in a test that mocks the network */ }
    return { refused: null, address: null, family: null };
  }
  const port = Number(u.port || (u.protocol === "https:" ? 443 : 80));
  if (BLOCKED_PORTS.has(port)) return no(`port ${port} is not a web port`);
  if (privateAddress(u.hostname)) return no(`${u.hostname} is not a public address`);
  // metadata services are reached by name as often as by address
  if (/(^|\.)(localhost|localdomain|internal|local|metadata\.google\.internal)$/i.test(u.hostname)) {
    return no(`${u.hostname} is not a public host`);
  }
  const literal = bare(u.hostname);
  if (net.isIP(literal)) {
    return { refused: null, address: literal, family: net.isIPv6(literal) ? 6 : 4 };
  }
  let addrs;
  try {
    addrs = await dns.lookup(u.hostname, { all: true, verbatim: true });
  } catch (err) {
    return no(`${u.hostname} does not resolve (${err.code || err.message})`);
  }
  if (!addrs.length) return no(`${u.hostname} does not resolve`);
  const bad = addrs.find((a) => privateAddress(a.address));
  if (bad) return no(`${u.hostname} resolves to ${bad.address}, which is not a public address`);
  // EVERY answer was public, so any of them is safe to pin to. The first is
  // taken rather than a random one, so a retry goes to the same place.
  return { refused: null, address: addrs[0].address, family: addrs[0].family === 6 ? 6 : 4 };
}

/** Why this URL may not be fetched, or null. */
export async function refuseUrl(url) {
  return (await checkUrl(url)).refused;
}

/**
 * THE REQUEST, NAILED TO THE ADDRESS THAT WAS CHECKED.
 *
 * This closes the hole the first version of the guard left open and wrote down
 * as residual risk: checkUrl resolves the name, and then fetch() resolves it
 * AGAIN. A host whose authoritative DNS an attacker controls can answer with a
 * public address for the check and a private one for the connection — classic
 * DNS rebinding — and the guard never sees the second answer.
 *
 * That note said Node's fetch cannot pin the socket. True of fetch, and not
 * true of Node: http.Agent and https.Agent take a `lookup`, and what a custom
 * lookup returns is where the socket goes. Measured before writing this — a
 * hostname that resolves nowhere reaches a pinned loopback server, a pin to an
 * address with nothing on it fails ECONNREFUSED rather than falling back to
 * DNS, and the Host header still carries the original name. For https the TLS
 * servername comes from the URL rather than the pinned address, so the
 * certificate is still validated against the real hostname.
 *
 * One name, resolved once, by us, and checked. Nothing resolves it again.
 *
 * IT ALSO TAKES BROTLI OUT OF THE PATH. fetch() advertises br and gzip, so
 * Node's decompressors saw bytes from twenty-five sites this business does not
 * control — which is the exposure the Dockerfile's note about CVE-2026-111497,
 * an out-of-bounds write in the Brotli decoder, is actually about. This asks
 * for identity. A server that compresses anyway is still handled, through zlib
 * with maxOutputLength set, so a decompression bomb cannot expand past the
 * ceiling either.
 */
function pinnedRequest(url, { headers = {}, address = null, family = 4, timeoutMs = TIMEOUT_MS, maxBytes = MAX_BYTES } = {}) {
  const mod = new URL(url).protocol === "https:" ? https : http;
  const agent = address
    ? new mod.Agent({
        keepAlive: false,
        lookup: (hostname, opts, cb) =>
          (opts && opts.all ? cb(null, [{ address, family }]) : cb(null, address, family)),
      })
    : undefined;

  return new Promise((resolve, reject) => {
    let settled = false;
    const finishWith = (fn, arg) => { if (!settled) { settled = true; clearTimeout(timer); fn(arg); } };

    const req = mod.request(url, { method: "GET", agent, headers: { ...headers, "accept-encoding": "identity" } }, (res) => {
      const chunks = [];
      let raw = 0;
      res.on("data", (c) => {
        raw += c.length;
        // The ceiling applies to the bytes ON THE WIRE too, so a response that
        // never ends cannot be read for ever. Four times the output cap leaves
        // room for a server that compressed against our wishes.
        if (raw > maxBytes * 4) { res.destroy(); return; }
        chunks.push(c);
      });
      const deliver = () => {
        let buf = Buffer.concat(chunks);
        const enc = String(res.headers["content-encoding"] || "").toLowerCase();
        const get = (n) => res.headers[String(n).toLowerCase()] ?? null;
        try {
          const o = { maxOutputLength: maxBytes };
          if (enc === "gzip") buf = zlib.gunzipSync(buf, o);
          else if (enc === "deflate") buf = zlib.inflateSync(buf, o);
          else if (enc === "br") buf = zlib.brotliDecompressSync(buf, o);
        } catch {
          // A truncated or oversized body is not a usable one. Saying so beats
          // handing the parser a fragment that reads like an empty feed.
          return finishWith(resolve, { status: res.statusCode, ok: false, encodingFailed: true, headers: { get }, body: "", text: () => "" });
        }
        const body = buf.subarray(0, maxBytes).toString("utf8");
        finishWith(resolve, {
          status: res.statusCode,
          ok: res.statusCode >= 200 && res.statusCode < 300,
          headers: { get }, body, text: () => body,
        });
      };
      res.on("aborted", deliver);
      res.on("end", deliver);
      res.on("error", (err) => finishWith(reject, err));
    });

    const timer = setTimeout(() => {
      req.destroy();
      const e = new Error("timed out");
      e.name = "TimeoutError";
      finishWith(reject, e);
    }, timeoutMs);
    timer.unref?.();
    req.on("error", (err) => finishWith(reject, err));
    req.end();
  });
}

const robotsCache = new Map();    // host -> { at, rules }
const lastHit = new Map();        // host -> timestamp
const conditional = new Map();    // url  -> { etag, lastModified }

/**
 * WHAT A HOST HAS TOLD US, KEPT WHERE THE NEXT PROCESS CAN READ IT.
 *
 * THE FAILURE THIS ANSWERS, AND IT WAS ARITHMETIC RATHER THAN BAD LUCK. Find a
 * Tender and Contracts Finder both began answering 429 in a hundredth of a
 * second with an empty body — an edge rate limiter, not a slow query, and
 * earned honestly. One run of the operator script asked Find a Tender for
 * about nineteen addresses during the source check and then the same nineteen
 * again during the sweep, because those are separate node processes and
 * MIN_INTERVAL lived in a Map that dies with each one. Three runs inside an
 * hour is a hundred requests to one government service from one address.
 *
 * So the spacing and the penalty box both go on the data volume, where every
 * process that follows can see them. Two consequences, and the second matters
 * more than the first: a cooling host costs no request at all, not even
 * robots.txt, and the reader is told when it clears instead of watching the
 * same four lines fail every time.
 *
 * Degrades to memory if the volume is not writable. A watcher that cannot
 * write a throttle file should still be polite, not refuse to run.
 */
const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.ETABLIX_DATA_DIR
  ? path.resolve(process.env.ETABLIX_DATA_DIR)
  : path.resolve(HERE, "..", "..", "data");
const HOSTS_FILE = path.join(DATA_DIR, "signals-hosts.json");

const BACKOFF_BASE = 15 * 60_000;   // first 429: a quarter of an hour
const BACKOFF_MAX = 6 * 3600_000;   // and never more than six hours

let hostsMemo = null;

function hosts() {
  if (hostsMemo) return hostsMemo;
  try { hostsMemo = JSON.parse(fs.readFileSync(HOSTS_FILE, "utf8")) || {}; }
  catch { hostsMemo = {}; }
  if (typeof hostsMemo !== "object" || Array.isArray(hostsMemo)) hostsMemo = {};
  return hostsMemo;
}

function rememberHost(host, patch) {
  const all = hosts();
  all[host] = { ...(all[host] || {}), ...patch };
  // Atomic, so a run interrupted halfway cannot leave a half-written file that
  // reads as "nothing is cooling" on the next run.
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${HOSTS_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(all, null, 2));
    fs.renameSync(tmp, HOSTS_FILE);
  } catch { /* memory only; politeness is kept either way */ }
}

/** When a host may be approached again, or 0 if it may be approached now. */
export function coolingUntil(host) {
  const until = Number((hosts()[host] || {}).until || 0);
  return until > Date.now() ? until : 0;
}

/**
 * Retry-After is either a count of seconds or an HTTP date, and a server under
 * load is entitled to say either. Honour what it asks for in preference to our
 * own guess, within reason — a header asking for a week is not a reason to
 * stop watching a portal for a week.
 */
export function retryAfterMs(header) {
  if (!header) return null;
  const secs = Number(String(header).trim());
  if (Number.isFinite(secs) && secs >= 0) return Math.min(secs * 1000, BACKOFF_MAX);
  const at = Date.parse(String(header));
  if (!Number.isNaN(at)) return Math.min(Math.max(at - Date.now(), 0), BACKOFF_MAX);
  return null;
}

/** Parse robots.txt into the groups that apply to us, plus any crawl delay. */
export function parseRobots(text) {
  const groups = [];
  let current = null;
  for (const raw of String(text || "").split("\n")) {
    const line = raw.replace(/#.*/, "").trim();
    if (!line) continue;
    const i = line.indexOf(":");
    if (i < 0) continue;
    const field = line.slice(0, i).trim().toLowerCase();
    const value = line.slice(i + 1).trim();
    if (field === "user-agent") {
      // A blank line is not required between groups in the wild, so a
      // user-agent line after rules starts a new group rather than adding
      // to the last one.
      if (!current || current.rules.length) groups.push((current = { agents: [], rules: [], delay: 0 }));
      current.agents.push(value.toLowerCase());
    } else if (current && (field === "disallow" || field === "allow")) {
      current.rules.push({ allow: field === "allow", path: value });
    } else if (current && field === "crawl-delay") {
      const n = Number(value);
      if (Number.isFinite(n) && n > 0) current.delay = Math.min(n, 120) * 1000;
    }
  }
  return groups;
}

/** The group that applies to us: our own name if named, otherwise "*". */
function applicable(groups, ua) {
  const name = ua.split("/")[0].toLowerCase();
  return groups.find((g) => g.agents.some((a) => a !== "*" && name.includes(a)))
      || groups.find((g) => g.agents.includes("*"))
      || { rules: [], delay: 0 };
}

/**
 * Longest-match wins, and Allow beats Disallow at equal length — the rule
 * every major crawler follows. An empty Disallow means "nothing is barred".
 */
export function allowed(group, pathname) {
  let best = null;
  for (const r of group.rules) {
    if (!r.path) { if (!r.allow) continue; }      // "Disallow:" with no value
    if (!r.path || !pathname.startsWith(r.path)) continue;
    if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow)) best = r;
  }
  return best ? best.allow : true;
}

async function robotsFor(origin) {
  const hit = robotsCache.get(origin);
  if (hit && Date.now() - hit.at < ROBOTS_TTL) return hit.rules;
  let groups = [];
  let closed = null;
  try {
    // Through the pinned path like everything else. robots.txt is the FIRST
    // request made to a host, so it is the first chance to be rebound.
    const robotsUrl = `${origin}/robots.txt`;
    const chk = await checkUrl(robotsUrl);
    if (chk.refused) throw new Error(chk.refused);
    const res = await pinnedRequest(robotsUrl, {
      headers: { "user-agent": UA, accept: "text/plain" },
      address: chk.address, family: chk.family, maxBytes: MAX_ROBOTS_BYTES,
    });
    // 404 means no robots.txt, which means everything is permitted. A 5xx
    // means the host could not tell us, and the conservative reading of a
    // host that cannot answer is to stay out until it can.
    // READ WITH A CEILING. This was an unbounded res.text(): a host that
    // answers robots.txt with a gigabyte of anything took the process down,
    // and robots.txt is the one request made to a host nobody has vetted.
    if (res.status === 200) groups = parseRobots((await res.text()).slice(0, MAX_ROBOTS_BYTES));
    else if (res.status >= 500) closed = "the host could not serve robots.txt (5xx)";
  } catch (err) {
    // UNREACHABLE IS NOT THE SAME AS FORBIDDEN, AND SAYING SO MATTERS.
    //
    // Both fail closed — staying out when the rules cannot be read is the
    // only defensible default. But the first check run from a machine with
    // no outbound access reported four live, well-run sites as "barred by
    // robots.txt", which is a statement about those sites that was untrue.
    // A diagnostic that blames the wrong party sends somebody to apologise
    // to a publisher for their own firewall.
    closed = `robots.txt could not be fetched (${err.name === "TimeoutError" ? "timed out" : err.message})`;
  }
  const rules = closed
    ? { rules: [{ allow: false, path: "/" }], delay: 0, unreachable: closed }
    : applicable(groups, UA);
  robotsCache.set(origin, { at: Date.now(), rules });
  return rules;
}

/**
 * Fetch a URL politely, or refuse and say why.
 *
 * Returns { ok, status, body, notModified, blocked, reason }. `blocked` is
 * robots refusing; it is not an error and must not be retried.
 */
export async function politeFetch(url, { now = Date.now } = {}) {
  let u;
  try { u = new URL(url); } catch { return { ok: false, reason: "not a url" }; }
  const first = await checkUrl(url);
  if (first.refused) return { ok: false, refused: true, reason: first.refused };

  // A COOLING HOST COSTS NOTHING, NOT EVEN ROBOTS.TXT. Checking robots first
  // would spend a request on the very host that has asked us to stop, which is
  // how a penalty box gets extended rather than served.
  const cool = coolingUntil(u.host);
  if (cool) {
    const mins = Math.ceil((cool - Date.now()) / 60_000);
    return { ok: false, cooling: true, until: cool,
      reason: `rate limited — not asking again for ${mins} min (until ${new Date(cool).toISOString().slice(11, 16)} UTC)` };
  }

  const group = await robotsFor(u.origin);
  if (group.unreachable) return { ok: false, unreachable: true, reason: group.unreachable };
  if (!allowed(group, u.pathname)) return { ok: false, blocked: true, reason: "robots.txt disallows this path" };

  // The last approach as recorded by ANY process, not just this one. The
  // check and the sweep are separate invocations and used to each start with a
  // clean memory, so five seconds apart was never five seconds apart.
  const wait = Math.max(MIN_INTERVAL, group.delay || 0);
  const seenAt = Math.max(lastHit.get(u.host) || 0, Number((hosts()[u.host] || {}).lastHit || 0));
  const since = now() - seenAt;
  if (since < wait) await sleep(wait - since);
  lastHit.set(u.host, now());
  rememberHost(u.host, { lastHit: now() });

  const prior = conditional.get(url) || {};
  // JSON IS IN THE LIST, AND IT WAS NOT.
  // TenderNed answered 406 Not Acceptable to a perfectly good request: the
  // accept header offered only HTML and XML, and it serves JSON. A notice API
  // that refuses on content negotiation reads on screen exactly like a dead
  // URL, and that is how the most valuable class of source in the file gets
  // written off as broken.
  const headers = { "user-agent": UA, accept: ACCEPT };
  if (prior.etag) headers["if-none-match"] = prior.etag;
  if (prior.lastModified) headers["if-modified-since"] = prior.lastModified;

  try {
    /**
     * FOLLOWED BY HAND, SO EVERY HOP IS CHECKED.
     *
     * redirect: "follow" checks the address once and then goes wherever it is
     * sent, which makes the guard above decoration: one 302 and the request
     * lands on the loopback interface. "manual" costs a short loop and makes
     * the check mean what it says.
     */
    let res;
    let target = url;
    let pin = first;
    for (let hop = 0; ; hop += 1) {
      res = await pinnedRequest(target, { headers, address: pin.address, family: pin.family });
      if (![301, 302, 303, 307, 308].includes(res.status)) break;
      const location = res.headers.get("location");
      if (!location) break;
      if (hop >= MAX_REDIRECTS) return { ok: false, reason: `more than ${MAX_REDIRECTS} redirects` };
      let next;
      try { next = new URL(location, target).toString(); } catch { return { ok: false, reason: "redirected to something that is not a url" }; }
      // Checked AND re-pinned: the hop gets its own resolution, validated, and
      // the socket for it is nailed to that answer.
      pin = await checkUrl(next);
      if (pin.refused) return { ok: false, refused: true, reason: `redirected to a target that was refused: ${pin.refused}` };
      target = next;
    }
    if (res.encodingFailed) return { ok: false, status: res.status, reason: "the body could not be decompressed within the size ceiling" };
    if (res.status === 304) return { ok: true, status: 304, notModified: true, body: "" };
    const etag = res.headers.get("etag");
    const lastModified = res.headers.get("last-modified");
    if (etag || lastModified) conditional.set(url, { etag, lastModified });
    /**
     * TOO MANY REQUESTS IS AN INSTRUCTION, NOT AN ERROR.
     *
     * Treated as a plain failure it reads on screen exactly like a dead URL,
     * and the next run makes the same requests again — which is what turned a
     * day of enthusiastic testing into a ban on two government services. 503
     * is included because a host under load saying "later" deserves the same
     * courtesy, and both carry Retry-After often enough to honour it.
     */
    if (res.status === 429 || res.status === 503) {
      let why = "";
      try { why = (await res.text()).slice(0, 500); } catch { /* usually empty */ }
      const strikes = Number((hosts()[u.host] || {}).strikes || 0) + 1;
      const asked = retryAfterMs(res.headers.get("retry-after"));
      const guessed = Math.min(BACKOFF_BASE * 2 ** (strikes - 1), BACKOFF_MAX);
      const until = now() + (asked ?? guessed);
      rememberHost(u.host, { until, strikes, why: `http ${res.status}` });
      const mins = Math.ceil((until - now()) / 60_000);
      return { ok: false, status: res.status, cooling: true, until, body: why,
        reason: `http ${res.status} — backing off ${mins} min${asked != null ? " (Retry-After)" : ""}, until ${new Date(until).toISOString().slice(11, 16)} UTC` };
    }

    if (!res.ok) {
      // KEEP A LITTLE OF THE ERROR BODY, AND ONLY A LITTLE.
      // A notice API that refuses a request almost always says which
      // parameter it wanted. Throwing that away left the check tool able to
      // report "http 400" and nothing else, which for a POST-only or
      // key-gated API is a dead end rather than a clue. Capped hard and never
      // stored on a signal — it exists for the diagnostic to print and
      // nothing else reads it.
      let why = "";
      try { why = (await res.text()).slice(0, 500); } catch { /* no body to read */ }
      return { ok: false, status: res.status, reason: `http ${res.status}`, body: why };
    }

    // Read with a ceiling. A listing page that is two megabytes is not a
    // listing page, and streaming the rest of it helps nobody.
    // It answered. Forget the strikes, so one bad afternoon does not keep
    // doubling a backoff for the rest of the week.
    if (Number((hosts()[u.host] || {}).strikes || 0)) rememberHost(u.host, { strikes: 0, until: 0, why: null });

    // The ceiling is applied inside pinnedRequest, on the wire and again after
    // any decompression, so there is nothing left to meter here.
    return { ok: true, status: res.status, body: res.body };
  } catch (err) {
    return { ok: false, reason: err.name === "TimeoutError" ? "timed out" : err.message };
  }
}

/** Test seam: forget what has been cached about hosts and pages. */
export function resetFetchState() {
  // The address guard is deliberately NOT touched here. resetFetchState()
  // forgets what has been learned about hosts between cases, and a unit test
  // that opened the seam once at the top of the file would otherwise have it
  // taken away by the first reset. A test that wants the guard back on calls
  // requirePublicHosts(), and every test file is its own process anyway.
  robotsCache.clear();
  lastHit.clear();
  conditional.clear();
  hostsMemo = {};
  // Emptied rather than removed: this file lives on the data volume beside
  // things that must never be deleted, and an empty object reads identically.
  try { if (fs.existsSync(HOSTS_FILE)) fs.writeFileSync(HOSTS_FILE, "{}"); } catch { /* memory is enough */ }
}
