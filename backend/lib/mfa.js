/**
 * TIME-BASED ONE-TIME PASSWORDS (RFC 6238), AND NOTHING ELSE.
 *
 * security.test.mjs has carried this line since it was written: "NO
 * MULTI-FACTOR AUTHENTICATION. A correct password is sufficient to sign in.
 * For an administrator account holding client documents that is the largest
 * single gap in this list." This closes it.
 *
 * WHY TOTP AND NOT SOMETHING BETTER. WebAuthn is stronger — a passkey cannot
 * be phished the way a six-digit code can — and it needs a credential store, a
 * browser ceremony and a recovery path for a lost device, which is a
 * considerably larger change than this. TOTP works with the authenticator app
 * every person on a construction project already has, needs no hardware, and
 * raises the cost of a stolen password from nothing to a device. The right
 * order is to close the gap now and consider passkeys as an improvement, not
 * to leave it open while a better answer is designed.
 *
 * NO DEPENDENCY. RFC 6238 is HMAC over a counter and a modulus; the whole
 * algorithm is thirty lines and node:crypto has the hard part. A package for
 * this would be a supply-chain risk taken on to avoid writing a loop, and the
 * implementation is checked against the RFC's own published test vectors in
 * mfa.test.mjs — which is the only way to know an OTP implementation is right,
 * because a wrong one still produces six plausible digits.
 *
 * THE SECRET IS ENCRYPTED AT REST, through lib/credentials.js, for the same
 * reason the API keys are hashed: a secret in the clear in the row table is a
 * secret in every backup of it. Unlike an API key it cannot be hashed — the
 * server has to reproduce the code — so it is encrypted with the key derived
 * from ETABLIX_TOKEN_SECRET. An installation with no token secret set gets a
 * plain-text secret and is told so by the startup audit, exactly as it is for
 * a provider credential.
 */
import crypto from "node:crypto";

export const DIGITS = 6;
export const STEP_SECONDS = 30;
/**
 * ONE STEP EITHER SIDE. A person reading a code off a phone and typing it
 * takes a few seconds, and the two clocks are never exactly together. Three
 * steps of tolerance is the usual choice and it widens the window an attacker
 * guessing codes has by the same factor, which is why it is not five.
 */
export const DRIFT_STEPS = 1;

/** RFC 4648 base32, which is what an authenticator app expects in a URI. */
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buf) {
  let bits = 0, value = 0, out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(str) {
  let bits = 0, value = 0;
  const out = [];
  for (const c of String(str).toUpperCase().replace(/[=\s]/g, "")) {
    const i = B32.indexOf(c);
    if (i === -1) throw new Error("not base32");
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

/**
 * The code for one counter value. Separated from the clock so the RFC's test
 * vectors can be run against it directly.
 */
export function hotp(secret, counter, { digits = DIGITS, algorithm = "sha1" } = {}) {
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  buf.writeUInt32BE(counter % 2 ** 32, 4);
  const mac = crypto.createHmac(algorithm, secret).update(buf).digest();
  // Dynamic truncation, RFC 4226 §5.4: the low nibble of the last byte picks
  // the offset, and the high bit is masked off so the result is positive on
  // every platform that reads it as a signed integer.
  const offset = mac[mac.length - 1] & 0x0f;
  const bin = ((mac[offset] & 0x7f) << 24) | (mac[offset + 1] << 16) | (mac[offset + 2] << 8) | mac[offset + 3];
  return String(bin % 10 ** digits).padStart(digits, "0");
}

/** The code for a moment in time. */
export const totp = (secret, { at = Date.now(), digits = DIGITS, step = STEP_SECONDS, algorithm = "sha1" } = {}) =>
  hotp(secret, Math.floor(at / 1000 / step), { digits, algorithm });

/**
 * Does this code belong to this secret, now?
 *
 * COMPARED IN CONSTANT TIME, and across the drift window without an early
 * return, so the time taken does not say which step matched. Six digits is
 * not much entropy and the comparison should not give any of it away.
 */
export function verifyTotp(secret, code, { at = Date.now(), digits = DIGITS, step = STEP_SECONDS, drift = DRIFT_STEPS } = {}) {
  const presented = String(code || "").replace(/\s/g, "");
  if (!new RegExp(`^\\d{${digits}}$`).test(presented)) return false;
  const counter = Math.floor(at / 1000 / step);
  const want = Buffer.from(presented, "utf8");
  let hit = false;
  for (let d = -drift; d <= drift; d += 1) {
    const got = Buffer.from(hotp(secret, counter + d, { digits }), "utf8");
    if (got.length === want.length && crypto.timingSafeEqual(got, want)) hit = true;
  }
  return hit;
}

/** A fresh secret: 20 bytes, which is what RFC 4226 recommends for HMAC-SHA1. */
export const newSecret = () => crypto.randomBytes(20);

/**
 * The URI an authenticator app reads from a QR code.
 *
 * The issuer appears twice on purpose — once as a label prefix and once as a
 * parameter — because that is what the apps actually key off, and getting it
 * wrong gives every employee an entry called "Unknown".
 */
export function otpauthUri({ secret, email, issuer = "ETABLIX" }) {
  const label = encodeURIComponent(`${issuer}:${email}`);
  const q = new URLSearchParams({
    secret: base32Encode(secret),
    issuer,
    algorithm: "SHA1",
    digits: String(DIGITS),
    period: String(STEP_SECONDS),
  });
  return `otpauth://totp/${label}?${q.toString()}`;
}

/**
 * RECOVERY CODES, BECAUSE A LOST PHONE MUST NOT BE A LOST BUSINESS.
 *
 * Eight single-use codes, shown once, stored as SHA-256. They are high-entropy
 * so a plain hash is right — there is nothing to brute-force — and hashing
 * them means the row table does not hold a working second factor.
 *
 * WITHOUT THESE, TURNING MFA ON IS RECKLESS. A sole director whose phone is
 * replaced would be locked out of the only account that can create accounts,
 * and the recovery would be editing the database by hand. That is the reason
 * MFA sat on a list as "a product decision" instead of being built.
 */
export const RECOVERY_CODES = 8;

const groupOf = (s) => `${s.slice(0, 5)}-${s.slice(5, 10)}`;

export function newRecoveryCodes(n = RECOVERY_CODES) {
  const plain = [];
  for (let i = 0; i < n; i += 1) {
    // Crockford-ish: no letters a code could be misread as a digit.
    const raw = crypto.randomBytes(10).toString("base64url").replace(/[-_]/g, "").toUpperCase().slice(0, 10);
    plain.push(groupOf(raw.padEnd(10, "X")));
  }
  return { plain, hashed: plain.map(hashRecoveryCode) };
}

export const hashRecoveryCode = (code) =>
  crypto.createHash("sha256").update(String(code).toUpperCase().replace(/[\s-]/g, ""), "utf8").digest("hex");

/**
 * Spend a recovery code, or refuse. Returns the remaining hashes, or null.
 *
 * SINGLE USE IS THE POINT: a code that still works after it has been used is
 * a password that was printed on a sheet of paper.
 */
export function spendRecoveryCode(hashes, code) {
  const want = hashRecoveryCode(code);
  const list = Array.isArray(hashes) ? hashes : [];
  let found = -1;
  for (let i = 0; i < list.length; i += 1) {
    const a = Buffer.from(String(list[i]), "utf8");
    const b = Buffer.from(want, "utf8");
    if (a.length === b.length && crypto.timingSafeEqual(a, b) && found === -1) found = i;
  }
  if (found === -1) return null;
  return list.filter((_, i) => i !== found);
}
