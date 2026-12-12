/**
 * THE SECOND FACTOR, CHECKED AGAINST THE RFC'S OWN NUMBERS.
 *
 *   node backend/test/mfa.test.mjs
 *
 * WHY THE VECTORS ARE THE WHOLE TEST. A wrong one-time-password
 * implementation does not look wrong: it produces six plausible digits, it
 * agrees with itself, and a test written from the implementation passes. It
 * fails the first time somebody tries to sign in with Google Authenticator,
 * because the only thing that matters is whether this agrees with every OTHER
 * implementation — and the way to know that is RFC 6238 Appendix B, which
 * publishes a known secret, six timestamps and the six codes they must give.
 *
 * Everything else here is the properties a second factor has to hold: a code
 * from two minutes ago is refused, a spent recovery code is refused, and the
 * comparisons do not leak which step or which code matched.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  hotp, totp, verifyTotp, base32Encode, base32Decode, newSecret, otpauthUri,
  newRecoveryCodes, spendRecoveryCode, hashRecoveryCode,
  DIGITS, STEP_SECONDS, DRIFT_STEPS, RECOVERY_CODES,
} from "../lib/mfa.js";

const ROOT = path.resolve(import.meta.dirname, "../..");
let pass = 0, fail = 0;
const ok = (c, m, saw) => {
  if (c) { pass++; console.log(`  ✓ ${m}`); }
  else { fail++; console.log(`  ✗ ${m}${saw !== undefined ? `\n      saw: ${String(saw).slice(0, 240)}` : ""}`); }
};

console.log("\n=== RFC 6238 Appendix B, which is the only test that proves interoperability ===\n");
{
  // The RFC's secret: the ASCII digits 1..0 repeated to twenty bytes.
  const K = Buffer.from("12345678901234567890", "ascii");
  for (const [t, want] of [
    [59, "94287082"],
    [1111111109, "07081804"],
    [1111111111, "14050471"],
    [1234567890, "89005924"],
    [2000000000, "69279037"],
    [20000000000, "65353130"],
  ]) {
    const got = hotp(K, Math.floor(t / 30), { digits: 8 });
    ok(got === want, `T=${t} gives ${want}`, got);
  }
  ok(totp(K, { at: 59_000, digits: 8 }) === "94287082",
     "and totp() agrees with hotp() once the clock is divided into steps");
}

console.log("\n=== the shape an authenticator app expects ===\n");
{
  ok(DIGITS === 6 && STEP_SECONDS === 30, `${DIGITS} digits on a ${STEP_SECONDS}-second step, which is what every app assumes`);
  const s = newSecret();
  ok(s.length === 20, "a twenty-byte secret, as RFC 4226 recommends for HMAC-SHA1", s.length);
  ok(base32Decode(base32Encode(s)).equals(s), "base32 round-trips, so the key a person types by hand is the key the server holds");
  ok(/^[A-Z2-7]+$/.test(base32Encode(s)), "with no padding and no lowercase, which some apps reject");
  const uri = otpauthUri({ secret: s, email: "justin@etablix.com" });
  ok(uri.startsWith("otpauth://totp/ETABLIX%3A"), "the label carries the issuer, or the entry reads 'Unknown' on the phone", uri.slice(0, 40));
  ok(/[?&]issuer=ETABLIX(&|$)/.test(uri), "AND the issuer parameter as well — the apps key off this one, not the label");
  ok(/digits=6/.test(uri) && /period=30/.test(uri), "and states the digits and the period rather than letting the app guess");
}

console.log("\n=== a code is accepted for a moment, not for a morning ===\n");
{
  const s = newSecret();
  const now = Date.now();
  ok(verifyTotp(s, totp(s, { at: now }), { at: now }), "the current code is accepted");
  ok(verifyTotp(s, totp(s, { at: now - 30_000 }), { at: now }),
     "and the one before it, because reading a code off a phone and typing it takes a few seconds");
  ok(verifyTotp(s, totp(s, { at: now + 30_000 }), { at: now }), "and the one after, because the two clocks are never together");
  ok(!verifyTotp(s, totp(s, { at: now - 90_000 }), { at: now }),
     "A CODE FROM NINETY SECONDS AGO IS REFUSED. The drift window widens an attacker's guessing window by the same factor it widens the honest one, which is why it is one step and not five");
  ok(DRIFT_STEPS === 1, "one step either side", DRIFT_STEPS);
  ok(!verifyTotp(s, "abcdef", { at: now }), "a non-numeric code is refused rather than compared");
  ok(!verifyTotp(s, "", { at: now }) && !verifyTotp(s, null, { at: now }), "and so is a missing one");
  ok(!verifyTotp(s, "12345", { at: now }) && !verifyTotp(s, "1234567", { at: now }),
     "and one of the wrong length, before any comparison happens");
  // A different secret must not open it, whatever the code.
  const other = newSecret();
  ok(!verifyTotp(s, totp(other, { at: now }), { at: now }), "a code from another secret is refused");
}

console.log("\n=== a lost phone is not a lost business ===\n");
{
  const { plain, hashed } = newRecoveryCodes();
  ok(plain.length === RECOVERY_CODES && hashed.length === RECOVERY_CODES, `${RECOVERY_CODES} codes issued`);
  ok(new Set(plain).size === RECOVERY_CODES, "all different");
  ok(hashed.every((h) => /^[0-9a-f]{64}$/.test(h)), "stored as a SHA-256, so the row table does not hold a working second factor");
  ok(!hashed.some((h) => plain.some((p) => h.includes(p.replace("-", "")))), "and the hash does not contain the code");

  const left = spendRecoveryCode(hashed, plain[0]);
  ok(Array.isArray(left) && left.length === RECOVERY_CODES - 1, "spending one leaves the rest", left?.length);
  ok(spendRecoveryCode(left, plain[0]) === null,
     "AND THE SAME CODE IS REFUSED THE SECOND TIME. One that still works after it has been used is a password printed on a sheet of paper");
  ok(spendRecoveryCode(hashed, plain[1].toLowerCase().replace("-", "")) !== null,
     "case and the dash are ignored, because somebody is reading this off paper");
  ok(spendRecoveryCode(hashed, "NOPE1-NOPE2") === null, "an invented code is refused");
  ok(spendRecoveryCode(undefined, plain[0]) === null && spendRecoveryCode([], plain[0]) === null,
     "and an account with no codes stored cannot be opened by one");
  ok(hashRecoveryCode("abcde-fghij") === hashRecoveryCode("ABCDE FGHIJ"), "the hash normalises before it hashes");
}

console.log("\n=== nothing here compares a secret with === ===\n");
{
  const src = fs.readFileSync(path.join(ROOT, "backend/lib/mfa.js"), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^[ \t]*\/\/.*$/gm, " ");
  ok(/crypto\.timingSafeEqual/.test(src), "codes and recovery codes are compared in constant time");
  ok(!/hit = true;\s*break/.test(src) && !/return true;[\s\S]{0,40}\}\s*\n\s*\}\s*\n\s*return false/.test(src),
     "and the drift loop does not return early, so the time taken does not say WHICH step matched");
  ok(!/require\(|from "otp|from "speakeasy|from "otplib/.test(src),
     "with no dependency: RFC 6238 is an HMAC and a modulus, and a package for it would be supply-chain risk taken on to avoid writing a loop");
  ok(/randomBytes\(20\)/.test(src), "and the secret comes from the CSPRNG");
}

console.log("\n=== the login route actually enforces it ===\n");
{
  const login = fs.readFileSync(path.join(ROOT, "backend/routes/auth.js"), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^[ \t]*\/\/.*$/gm, " ");
  const pwIndex = login.indexOf("okPassword");
  const mfaIndex = login.indexOf("user.mfaEnabled");
  ok(mfaIndex > pwIndex,
     "THE CODE IS CHECKED AFTER THE PASSWORD. Asking for a code first tells an attacker which accounts exist and which have MFA, which is a map of who to phish");
  ok(/mfaRequired: true/.test(login), "a client is told a code is needed, rather than being given a bare 401");
  ok(/durableHit\([\s\S]{0,200}login:account/.test(login.slice(mfaIndex)),
     "A WRONG CODE SPENDS THE ACCOUNT'S ALLOWANCE. Six digits is a million possibilities, so an unlimited code field is a game an attacker wins");
  ok(/sealSecret\(/.test(login) && /unsealSecret\(/.test(login),
     "the secret is encrypted at rest through the same path as a provider credential — it cannot be hashed, because the server has to reproduce the code from it");
  ok(/sessionsValidFrom: Date\.now\(\)/.test(login.slice(login.indexOf("mfa/disable"))),
     "and turning it off ends every session, because the sessions were opened under the old arrangement");
  const disable = login.slice(login.indexOf("mfa/disable"));
  ok(/verifyTotp|spendRecoveryCode/.test(disable),
     "A LIVE SESSION ALONE CANNOT TURN IT OFF. If it could, a stolen session token would remove the second factor, which is the thing it exists to survive");
}

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
