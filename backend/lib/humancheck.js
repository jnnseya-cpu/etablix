/**
 * Human verification for the public forms — no third-party CAPTCHA,
 * three server-enforced gates a browser passes invisibly:
 *
 *   1. Signed challenge token — issued by GET /api/human-check, HMAC'd
 *      with a per-process secret, single-use, and only valid once it is
 *      at least MIN_AGE_MS old (a fill-time trap: scripts submit in
 *      milliseconds, people don't) and at most MAX_AGE_MS old.
 *   2. Proof-of-work — the browser must find a nonce whose SHA-256 with
 *      the token starts with POW_PREFIX. Milliseconds for one visitor,
 *      real money at bot-spam volume.
 *   3. Honeypot — a visually hidden "website" field no person can see.
 *      Anything in it is an automated submission.
 */

import crypto from "node:crypto";

const SECRET = crypto.randomBytes(32); // per-process, like auth tokens
const MIN_AGE_MS = 3000;
const MAX_AGE_MS = 2 * 60 * 60 * 1000;
const POW_PREFIX = "000"; // 12 bits — ~4k hashes per submission

/**
 * SPENT NONCES, AND A CEILING ON HOW MANY ARE REMEMBERED.
 *
 * A nonce is recorded so a challenge cannot be used twice, and each one was
 * kept for the full two-hour validity with a sweeper that only removed the
 * expired. Nothing bounded the map. The proof-of-work is twelve bits —
 * about four thousand hashes, which is microseconds — so an attacker could
 * add entries about as fast as they could open connections, and for two hours
 * none of them were removable. The replay defence was a memory leak with a
 * tap on it.
 *
 * Bounded now, and when the bound is reached the OLDEST spent nonces are
 * dropped first. Dropping an old one means a challenge issued two hours ago
 * could in principle be replayed, which is the lesser failure by a wide
 * margin: the alternative is the process running out of memory, and a
 * replayed challenge still has to satisfy the honeypot and the rate limit on
 * the form behind it.
 */
const MAX_NONCES = 50_000;
const usedNonces = new Map(); // nonce → expiry

function sweepNonces() {
  const now = Date.now();
  for (const [nonce, expiry] of usedNonces) if (expiry < now) usedNonces.delete(nonce);
  if (usedNonces.size <= MAX_NONCES) return;
  // Map preserves insertion order, so the first keys are the oldest.
  let drop = usedNonces.size - MAX_NONCES;
  for (const nonce of usedNonces.keys()) {
    usedNonces.delete(nonce);
    if (--drop <= 0) break;
  }
}
setInterval(sweepNonces, 10 * 60 * 1000).unref();

/** For the tests and the health view. */
export const spentNonces = () => usedNonces.size;

const sign = (payload) =>
  crypto.createHmac("sha256", SECRET).update(payload).digest("hex").slice(0, 32);

/** A fresh challenge for the browser: token to hold, work to do, time to wait. */
export function issueChallenge() {
  const payload = `${Date.now().toString(36)}.${crypto.randomBytes(8).toString("hex")}`;
  return { token: `${payload}.${sign(payload)}`, powPrefix: POW_PREFIX, minWaitMs: MIN_AGE_MS };
}

/** Returns null when the submission verifies as human, else a failure code. */
function verify(token, pow) {
  const [ts, nonce, sig] = String(token || "").split(".");
  if (!ts || !nonce || !sig) return "invalid";
  // Compared the way the webhook signature is compared. The secret is
  // per-process and the digest is 128 bits, so this is consistency rather
  // than a route anybody was going to walk — but one of these files comparing
  // an HMAC with === and the other not is how the wrong habit spreads.
  const want = Buffer.from(sign(`${ts}.${nonce}`), "utf8");
  const got = Buffer.from(String(sig), "utf8");
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return "invalid";
  const age = Date.now() - parseInt(ts, 36);
  if (!(age >= 0) || age > MAX_AGE_MS) return "invalid";
  if (age < MIN_AGE_MS) return "too_fast";
  const hash = crypto.createHash("sha256").update(`${token}:${String(pow || "").slice(0, 20)}`).digest("hex");
  if (!hash.startsWith(POW_PREFIX)) return "invalid";
  if (usedNonces.has(nonce)) return "invalid";
  if (usedNonces.size >= MAX_NONCES) sweepNonces();
  usedNonces.set(nonce, Date.now() + MAX_AGE_MS);
  return null;
}

/** Middleware for public form POSTs. Mount after the multipart parser. */
export function requireHuman(req, res, next) {
  if (String(req.body?.website || "").trim()) {
    // Honeypot tripped — automated submission; no retry hint.
    console.warn(`human-check: honeypot tripped on ${req.originalUrl}`);
    return res.status(400).json({ error: "This submission could not be accepted." });
  }
  const fail = verify(req.body?.hct, req.body?.pow);
  if (fail) {
    console.warn(`human-check: rejected (${fail}) on ${req.originalUrl}`);
    return res.status(400).json({
      error: "We couldn't verify this submission — please try again.",
      code: `human_${fail}`,
    });
  }
  next();
}
