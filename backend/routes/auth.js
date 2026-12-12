import { Router } from "express";
import { collection, update } from "../lib/store.js";
import { newSecret, verifyTotp, otpauthUri, base32Encode, newRecoveryCodes, spendRecoveryCode, RECOVERY_CODES } from "../lib/mfa.js";
import { sealSecret, unsealSecret, atRest } from "../lib/credentials.js";
import { issueToken, issueViewToken, VIEW_TTL_MINUTES } from "../lib/auth.js";
import { verifyPassword } from "../lib/auth.js";
import { requireAuth } from "../middleware/auth.js";
import { durableHit, clientAddress } from "../lib/ratelimit.js";
import { validateLogin } from "../../shared/validation.js";

const router = Router();

/**
 * POST /api/auth/login — employee sign-in.
 *
 * Two limits, not one. The address limit stops a script working through
 * a password list from one place; the account limit stops the same
 * account being attacked from many places, which is what a botnet does
 * and what an address limit alone never sees. Both are deliberately
 * generous against a person who has mistyped their password twice.
 */
/**
 * POST /api/auth/login — employee sign-in.
 *
 * Only FAILURES count against the limit. A limit on attempts punishes
 * the office that signs in twenty people at nine o'clock; a limit on
 * failures only ever meets somebody guessing.
 *
 * Two counters, not one. The address counter stops a script working
 * through a password list from one place. The account counter stops the
 * same account being attacked from many places, which is what a botnet
 * does and what an address counter never sees.
 */
const FAILURE_WINDOW = 15 * 60_000;
const PER_ADDRESS = 30;
const PER_ACCOUNT = 10;

router.post("/login", async (req, res) => {
  const { ok, errors, data } = validateLogin(req.body);
  if (!ok) return res.status(400).json({ error: errors[0], errors });

  const address = clientAddress(req);
  // DURABLE, not in-memory: a restart must not forgive thirty wrong
  // passwords, and this platform auto-deploys. See durableHit().
  const failures = (key, max) => durableHit({ windowMs: FAILURE_WINDOW, max, key, peek: true });
  const byAddress = failures(`login:ip:${address}`, PER_ADDRESS);
  const byAccount = failures(`login:account:${data.email}`, PER_ACCOUNT);
  if (!byAddress.allowed || !byAccount.allowed) {
    const wait = Math.max(byAddress.retryAfterSeconds, byAccount.retryAfterSeconds);
    res.setHeader("Retry-After", String(wait));
    return res.status(429).json({
      error: byAccount.allowed
        ? "Too many failed sign-ins from this address. Wait fifteen minutes and try again."
        : "This account has had too many failed sign-ins. Wait fifteen minutes, or ask your administrator to reset the password.",
      retryAfterSeconds: wait,
    });
  }

  const user = collection("users").find((u) => u.email === data.email);
  // The password is verified even when there is no such account, so that
  // a wrong address and a wrong password take the same time to answer.
  // Otherwise the response time is a list of who works here.
  const okPassword = await verifyPassword(data.password, user?.password || "0".repeat(32) + ":" + "0".repeat(128));
  if (!user || !okPassword || user.active === false) {
    durableHit({ windowMs: FAILURE_WINDOW, max: PER_ADDRESS, key: `login:ip:${address}` });
    durableHit({ windowMs: FAILURE_WINDOW, max: PER_ACCOUNT, key: `login:account:${data.email}` });
    if (user && okPassword && user.active === false) {
      return res.status(401).json({ error: "This account has been deactivated. Contact your administrator." });
    }
    return res.status(401).json({ error: "Invalid email or password." });
  }

  /**
   * AND THE PASSWORD IS NO LONGER SUFFICIENT, WHERE MFA IS ON.
   *
   * security.test.mjs named this as the largest single gap in its residual
   * risk: a correct password was the whole of authentication, for an
   * administrator account holding client documents.
   *
   * THE SECOND FACTOR IS CHECKED AFTER THE PASSWORD, NOT BEFORE. Asking for a
   * code before the password is right tells an attacker which accounts exist
   * and which have MFA, which is a map of who to phish.
   *
   * THE FAILURE COUNTER IS THE SAME ONE. Six digits is a million
   * possibilities and a thirty-second window, so an unlimited code field is a
   * guessing game an attacker wins. A wrong code spends the account's
   * allowance exactly as a wrong password does — and that allowance now lives
   * in the store, so it survives a restart.
   */
  if (user.mfaEnabled) {
    const code = String(req.body?.code || "").trim();
    if (!code) {
      return res.status(401).json({
        error: "Enter the six-digit code from your authenticator app.",
        mfaRequired: true,
      });
    }
    const secret = unsealSecret(user.mfaSecret);
    const bySecret = secret ? verifyTotp(Buffer.from(secret, "base64"), code) : false;
    const remaining = bySecret ? null : spendRecoveryCode(user.mfaRecovery, code);
    if (!bySecret && remaining === null) {
      durableHit({ windowMs: FAILURE_WINDOW, max: PER_ADDRESS, key: `login:ip:${address}` });
      durableHit({ windowMs: FAILURE_WINDOW, max: PER_ACCOUNT, key: `login:account:${data.email}` });
      return res.status(401).json({ error: "That code is not valid.", mfaRequired: true });
    }
    if (remaining) {
      // A RECOVERY CODE IS SPENT WHETHER OR NOT THE REST OF THE REQUEST
      // SUCCEEDS. One that still works after being used is a password on a
      // sheet of paper.
      update("users", user.id, { mfaRecovery: remaining, mfaRecoveryUsedAt: Date.now() });
    }
  }

  res.json({
    token: issueToken(user),
    user: {
      id: user.id, name: user.name, email: user.email, role: user.role,
      mfaEnabled: Boolean(user.mfaEnabled),
      mfaRecoveryRemaining: user.mfaEnabled ? (user.mfaRecovery || []).length : null,
    },
  });
});

/* ------------------------------------------------------------------- mfa */
/**
 * ENROLMENT IS TWO STEPS ON PURPOSE.
 *
 * begin() hands out a secret and stores it as PENDING. enable() is the one
 * that turns it on, and only after a code generated from that secret has been
 * typed back — which proves the app actually holds it. Turning it on at step
 * one locks somebody out of their own account whenever a QR code fails to
 * scan, and the person it locks out is the one who has to fix it.
 */
router.post("/mfa/begin", requireAuth, (req, res) => {
  const user = collection("users").find((u) => u.id === req.user.sub);
  if (!user) return res.status(404).json({ error: "Account not found." });
  if (user.mfaEnabled) return res.status(409).json({ error: "Two-factor authentication is already on for this account. Turn it off first if you are moving to a new phone." });
  const secret = newSecret();
  update("users", user.id, { mfaPending: sealSecret(secret.toString("base64")), mfaPendingAt: Date.now() });
  res.json({
    otpauthUri: otpauthUri({ secret, email: user.email }),
    manualKey: base32Encode(secret),
    atRest: atRest(),
    note: atRest() === "plaintext"
      ? "ETABLIX_TOKEN_SECRET is not set, so this secret is stored in the database in plain text. Set it before relying on this."
      : "Scan it, then send back the six digits your app shows.",
  });
});

/**
 * Turn it on, and hand over the recovery codes ONCE.
 *
 * WITHOUT RECOVERY CODES THIS WOULD BE RECKLESS TO SHIP. A sole director whose
 * phone is replaced would be locked out of the only account that can create
 * accounts, and the way back would be editing the database by hand.
 */
router.post("/mfa/enable", requireAuth, (req, res) => {
  const user = collection("users").find((u) => u.id === req.user.sub);
  if (!user) return res.status(404).json({ error: "Account not found." });
  if (user.mfaEnabled) return res.status(409).json({ error: "Already on." });
  const pending = unsealSecret(user.mfaPending);
  if (!pending) return res.status(400).json({ error: "Start again — there is no enrolment in progress for this account." });
  const code = String(req.body?.code || "").trim();
  if (!verifyTotp(Buffer.from(pending, "base64"), code)) {
    return res.status(400).json({ error: "That code does not match. Check your phone's clock is set automatically, and try the next code." });
  }
  const { plain, hashed } = newRecoveryCodes();
  update("users", user.id, {
    mfaEnabled: true,
    mfaSecret: user.mfaPending,
    mfaPending: undefined,
    mfaPendingAt: undefined,
    mfaEnabledAt: Date.now(),
    mfaRecovery: hashed,
  });
  res.json({
    enabled: true,
    recoveryCodes: plain,
    recoveryWarning: `Shown once. Only a hash of each is stored, so these cannot be shown again. Keep them somewhere that is not the phone holding the authenticator — ${RECOVERY_CODES} single-use codes, and each stops working when it is used.`,
  });
});

/**
 * Turn it off. A current code or a recovery code is required.
 *
 * A SESSION IS NOT ENOUGH. If a live session could switch the second factor
 * off, then a stolen session token removes it — and the whole point of the
 * second factor is that a stolen credential is not sufficient on its own.
 */
router.post("/mfa/disable", requireAuth, (req, res) => {
  const user = collection("users").find((u) => u.id === req.user.sub);
  if (!user) return res.status(404).json({ error: "Account not found." });
  if (!user.mfaEnabled) return res.json({ enabled: false });
  const code = String(req.body?.code || "").trim();
  const secret = unsealSecret(user.mfaSecret);
  const bySecret = secret ? verifyTotp(Buffer.from(secret, "base64"), code) : false;
  if (!bySecret && spendRecoveryCode(user.mfaRecovery, code) === null) {
    return res.status(401).json({ error: "Send a current code from the app, or one of your recovery codes." });
  }
  update("users", user.id, {
    mfaEnabled: false, mfaSecret: undefined, mfaRecovery: undefined,
    mfaDisabledAt: Date.now(),
    // Every session ends: turning the second factor off is a change to how
    // this account is protected, and the sessions opened under the old
    // arrangement should not outlive it.
    sessionsValidFrom: Date.now(),
  });
  res.json({ enabled: false });
});

/** GET /api/auth/mfa — is it on, and how many recovery codes are left. */
router.get("/mfa", requireAuth, (req, res) => {
  const user = collection("users").find((u) => u.id === req.user.sub);
  if (!user) return res.status(404).json({ error: "Account not found." });
  res.json({
    enabled: Boolean(user.mfaEnabled),
    enabledAt: user.mfaEnabledAt || null,
    recoveryRemaining: (user.mfaRecovery || []).length,
    atRest: atRest(),
  });
});

/**
 * GET /api/auth/view-token — a short-lived credential for a link.
 *
 * A browser sends no Authorization header on a plain navigation, so a file
 * download, a document render and an email preview have to carry something in
 * the URL. This is that something: fifteen minutes, this reader only, and
 * refused by requireAuth, so it cannot call the API if it is lifted out of a
 * log. The session token is no longer accepted in a query string at all.
 */
router.get("/view-token", requireAuth, (req, res) => {
  const user = collection("users").find((u) => u.id === req.user.sub);
  if (!user) return res.status(404).json({ error: "Account not found." });
  res.json({ token: issueViewToken(user), expiresInSeconds: VIEW_TTL_MINUTES * 60 });
});

/** GET /api/auth/me — current session. */
router.get("/me", requireAuth, (req, res) => {
  res.json({ user: req.user });
});

/**
 * POST /api/auth/logout-all — end every session on this account.
 *
 * The one thing a person can do for themselves when they think a device
 * has been lost: their own sessions, including this one, stop working
 * immediately.
 */
router.post("/logout-all", requireAuth, (req, res) => {
  const user = collection("users").find((u) => u.id === req.user.sub);
  if (!user) return res.status(404).json({ error: "Account not found." });
  update("users", user.id, { sessionsValidFrom: Date.now() });
  res.json({ ended: true });
});

export default router;
