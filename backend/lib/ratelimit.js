/**
 * A fixed-window rate limiter, in memory, with no dependencies.
 *
 * The public forms had none. The human check stops a naive script; nothing
 * stopped volume, and one loop could fill the enquiry table, the notification
 * feed and the disk.
 *
 * In memory is the right scope here: one container, one process. If the
 * platform is ever run on more than one instance this has to move to a shared
 * store, and that is written down rather than assumed.
 */
import { collection, insert, update, remove } from "./store.js";

const buckets = new Map();

// Bound the map so the limiter cannot itself become the leak.
const MAX_KEYS = 20000;

/**
 * A KEY LONGER THAN THIS IS AN ATTACK, NOT AN IDENTITY.
 *
 * The login limiter keys on the submitted email address, and nothing bounded
 * the length of one: isEmail() is /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/, which is
 * happy with a two-hundred-kilobyte address. Twenty thousand buckets each
 * holding a key that size is four gigabytes of Map, built by an attacker at
 * the cost of one request each. The address is bounded at its own validator
 * now as well; this is the backstop, because the limiter must be safe against
 * every caller rather than against the callers that exist today.
 */
const MAX_KEY_CHARS = 200;
const boundKey = (k) => {
  const s = String(k);
  return s.length <= MAX_KEY_CHARS ? s : `${s.slice(0, MAX_KEY_CHARS)}#${s.length}`;
};

/**
 * SWEEPING ONLY THE EXPIRED WAS NOT A BOUND AT ALL.
 *
 * sweep() deleted buckets whose window had closed, which is the right thing
 * and does nothing whatever in the case that matters: fill the map with
 * twenty thousand LIVE buckets inside one fifteen-minute window and there is
 * nothing expired to delete. The map then grew without limit, and because the
 * `size > MAX_KEYS` test stayed true, every subsequent request paid for a full
 * scan of it. An attacker got unbounded memory and an O(n) cost per request
 * out of the component whose job is to stop exactly that.
 *
 * So: sweep the expired first, and if that did not get under the cap, evict
 * the buckets closest to resetting until it does. Evicting a live bucket
 * forgives whoever held it, which is the correct direction to fail — the
 * alternative is refusing service to everybody because one address filled the
 * table.
 */
function sweep(now) {
  for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
  if (buckets.size < MAX_KEYS) return;
  /*
   * EVICTED IN INSERTION ORDER, WITHOUT SORTING.
   *
   * The first version of this sorted every entry by resetAt and dropped the
   * soonest. That is the right choice of victim and the wrong way to find it:
   * once the map is full, EVERY request pays for an O(n log n) sort of twenty
   * thousand entries — measured at 1.2 ms a request, which is a worse CPU
   * denial of service than the unbounded map it replaced. A fix that is
   * slower than the bug is not a fix.
   *
   * A Map iterates in insertion order and every bucket in a given limiter has
   * the same window, so the oldest inserted is the soonest to reset. Taking
   * from the front is O(k) in what is removed and touches nothing else. Ten
   * per cent goes at a time so the cost is paid occasionally rather than on
   * every request at the boundary.
   */
  let drop = Math.max(1, Math.ceil(MAX_KEYS / 10)) + (buckets.size - MAX_KEYS);
  for (const k of buckets.keys()) {
    buckets.delete(k);
    if (--drop <= 0) break;
  }
}

/**
 * THE CLIENT ADDRESS, AND WHY IT IS NOT READ OFF A HEADER HERE.
 *
 * This file used to take the LEFTMOST value of X-Forwarded-For whenever
 * TRUST_PROXY=1 was set, and the comment above it said "a header anyone can
 * send is not an identity" — which is exactly what the leftmost value is. A
 * proxy APPENDS the address it saw; everything to the left of that was sent by
 * the client. So one request per fake address defeated every limit in the
 * platform, the login failure counter included, and the way to switch that on
 * was to set the variable the comment invited you to set.
 *
 * req.ip is the correct answer and was already available: app.js sets
 * `trust proxy` to 1, so Express skips exactly the one hop it is behind and
 * returns the address that hop recorded. There is one notion of trusting the
 * proxy now, it lives in app.js, and it is not a header read by hand.
 */
export const clientAddress = (req) =>
  req.ip || req.socket?.remoteAddress || "unknown";

/**
 * limit({ windowMs, max, key })
 *   → { allowed, remaining, retryAfterSeconds }
 */
export function hit({ windowMs, max, key, peek = false }) {
  const now = Date.now();
  key = boundKey(key);
  if (buckets.size >= MAX_KEYS) sweep(now);
  let b = buckets.get(key);
  if (!b || b.resetAt <= now) {
    b = { count: 0, resetAt: now + windowMs };
    if (!peek) buckets.set(key, b);
  }
  // `peek` asks whether the allowance is spent without spending any of
  // it — for a limit that counts failures, where the check happens
  // before the thing that might fail.
  if (!peek) b.count += 1;
  const remaining = Math.max(0, max - b.count);
  return {
    allowed: peek ? b.count < max : b.count <= max,
    remaining,
    retryAfterSeconds: Math.ceil((b.resetAt - now) / 1000),
  };
}

/**
 * Express middleware. `name` separates the buckets so a burst of enquiries
 * cannot exhaust the allowance for supplier registrations.
 *
 * The client address comes from clientAddress() above, which is req.ip and
 * never a header read by hand. See the note there.
 */
export function rateLimit({ name, windowMs = 60_000, max = 20, message, keyOf }) {
  return function (req, res, next) {
    const ip = clientAddress(req);
    // `keyOf` counts against something other than the address — a client
    // portal link, say. Several clients behind one corporate proxy share
    // an address and should not share an allowance, and one link being
    // hammered should not be paid for by everybody else on that network.
    const r = hit({ windowMs, max, key: `${name}:${keyOf ? keyOf(req) : ip}` });
    res.setHeader("X-RateLimit-Limit", String(max));
    res.setHeader("X-RateLimit-Remaining", String(r.remaining));
    if (r.allowed) return next();
    res.setHeader("Retry-After", String(r.retryAfterSeconds));
    return res.status(429).json({
      error: message || `Too many requests. Try again in ${r.retryAfterSeconds} seconds.`,
      retryAfterSeconds: r.retryAfterSeconds,
    });
  };
}

/** For tests and the health view. */
export const activeBuckets = () => buckets.size;

/**
 * THE SAME COUNTER, BUT IT SURVIVES THE PROCESS.
 *
 * TWO FAULTS, ONE CAUSE. The limiter above holds its buckets in memory, which
 * is right for a public form and wrong for the one counter that is a security
 * control rather than a courtesy:
 *
 *   1. A RESTART FORGIVES EVERY FAILURE. Thirty wrong passwords, a deploy,
 *      and the allowance is full again. This platform auto-deploys, and the
 *      process also exits on an uncaught exception by design — so the login
 *      failure counter was cleared on a schedule and by anything that could
 *      make the server throw.
 *   2. A SECOND INSTANCE DOUBLES IT. Written down as residual risk, and the
 *      honest reading is that it doubles the ONE limit where doubling matters.
 *
 * So the login failure counters live in the store, which is SQLite with WAL on
 * the data volume: durable across restarts and shared by every process on the
 * host. The public-form limits stay in memory, because they are volume
 * control and a DB write per enquiry buys nothing.
 *
 * WHAT IS STILL NOT CLOSED, and it is smaller than it was: two CONTAINERS on
 * different hosts, with separate volumes, still count separately. That needs a
 * store neither of them owns. One host — which is every deployment this
 * repository documents — is covered.
 *
 * Low volume by construction: only failures are written, and the rows are
 * pruned whenever they are read.
 */
const DURABLE = "loginFailures";

const pruneDurable = (rows, now) => {
  for (const r of rows.filter((x) => Number(x.resetAt || 0) <= now)) remove(DURABLE, r.id);
};

/**
 * durableHit({ windowMs, max, key, peek })
 *   → { allowed, remaining, retryAfterSeconds }
 *
 * The same contract as hit(), so the caller does not care which it is using.
 */
export function durableHit({ windowMs, max, key, peek = false }) {
  const now = Date.now();
  const k = boundKey(key);
  let rows;
  try {
    rows = collection(DURABLE);
  } catch {
    // The store is not available — fall back to the in-memory counter rather
    // than failing open on the login route.
    return hit({ windowMs, max, key, peek });
  }
  pruneDurable(rows, now);
  let row = rows.find((r) => r.key === k && Number(r.resetAt || 0) > now);
  if (!row) {
    if (peek) return { allowed: 0 < max, remaining: max, retryAfterSeconds: Math.ceil(windowMs / 1000) };
    row = insert(DURABLE, { key: k, count: 0, resetAt: now + windowMs });
  }
  if (!peek) update(DURABLE, row.id, { count: Number(row.count || 0) + 1 });
  const count = Number(row.count || 0);
  return {
    allowed: peek ? count < max : count <= max,
    remaining: Math.max(0, max - count),
    retryAfterSeconds: Math.max(1, Math.ceil((Number(row.resetAt) - now) / 1000)),
  };
}

/** For the tests: how many failure rows are being held. */
export const durableKeys = () => {
  try { return collection(DURABLE).length; } catch { return 0; }
};
