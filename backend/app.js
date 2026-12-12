/**
 * ETABLIX web server.
 *
 *   /                → public marketing site   (frontend/public)
 *   /internal        → employee portal          (frontend/internal)
 *   /shared          → shared browser modules   (shared/)
 *   /api/...         → JSON API (auth, leads, subcontractors, construx, veryx)
 */

import express from "express";
import { securityHeaders } from "./lib/securityheaders.js";
import { collection, update, flush, counts, trimCapped, close as closeStore, recordLedger } from "./lib/store.js";
import { auditSecretStorage } from "./lib/ai.js";
import { migrateApiKeys } from "./lib/veryx.js";
import { packBytes } from "./lib/runstore.js";
import { startHeartbeat, stopHeartbeat, heartbeatState } from "./lib/heartbeat.js";
import { viewCounter, startViewFlush, stopViewFlush, importLegacyTraffic } from "./lib/reach.js";
import { canonicalUrl } from "./lib/canonical-url.js";
import { retiredUrls } from "./lib/retired-urls.js";
import { requireAuth, requireRole } from "./middleware/auth.js";
import { ROLES } from "../shared/constants.js";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { load, isDemoMode } from "./lib/store.js";

import authRoutes from "./routes/auth.js";
import leadRoutes from "./routes/leads.js";
import subcontractorRoutes from "./routes/subcontractors.js";
import construxRoutes from "./routes/construx.js";
import veryxRoutes from "./routes/veryx.js";
import veryxPublicRoutes from "./routes/veryx-public.js";
import statsRoutes from "./routes/stats.js";
import fileRoutes from "./routes/files.js";
import playbookRoutes from "./routes/playbook.js";
import userRoutes from "./routes/users.js";
import integrationRoutes from "./routes/integrations.js";
import commsRoutes from "./routes/comms.js";
import adminRoutes from "./routes/admin.js";
import automationRoutes from "./routes/automation.js";
import commercialRoutes from "./routes/commercial.js";
import orgRoutes from "./routes/org.js";
import l7Routes from "./routes/l7.js";
import agentosRoutes from "./routes/agentos.js";
import trendintelRoutes from "./routes/trendintel.js";
import webhookRoutes from "./routes/webhooks.js";
import engineRoutes from "./routes/engines.js";
import signalRoutes from "./routes/signals.js";
import { bindPorts } from "./lib/l7/bootstrap.js";
import docsRoutes from "./routes/docs.js";
import agentRoutes, { failOrphanedRuns, sweepRunPacks } from "./routes/agents.js";
import paymentRoutes from "./routes/payments.js";
import engagementRoutes from "./routes/engagements.js";
import clientRoutes from "./routes/clients.js";
import reachRoutes from "./routes/reach.js";
import { startScheduler } from "./lib/automation.js";
import { issueChallenge } from "./lib/humancheck.js";
import { rateLimit } from "./lib/ratelimit.js";
import { reportError } from "./lib/alerts.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, "..");

const app = express();
app.disable("x-powered-by");
// Set here rather than in the proxy: they were in deploy/Caddyfile only, so
// two of the three supported deployment routes shipped with none of them.
app.use(securityHeaders());
app.set("trust proxy", 1); // correct client IPs behind Caddy/nginx/platform proxies
// 200kb was sized for an invoice. A Site Systems Diagnostic is twelve
// deliverables and a reconciliation ledger of sixty-five rows — the first
// real one ran to several hundred kilobytes of text — and the document
// studio posts every section as JSON. So the report the client pays for
// could be produced by the agent and then refused by the body parser on
// the way to becoming a document, with nothing but "request entity too
// large" to say why. The larger limit is applied ONLY to the documents
// API, which is behind authentication; everything else keeps the small
// one, because a public endpoint accepting megabytes of JSON is a denial
// of service waiting to be found.
app.use("/api/docs", express.json({ limit: "12mb" }));
// The inbound webhook endpoint is verified against a signature over the RAW
// bytes, so it must not be parsed into an object first: JSON.stringify is not
// required to reproduce key order or whitespace, and a signature recomputed
// over a re-serialised body would pass while proving nothing about what was
// actually sent. Mounted before the JSON parser so this path keeps its bytes.
app.use("/api/webhooks/inbound", express.raw({ type: "*/*", limit: "200kb" }));
app.use(express.json({ limit: "200kb" }));

// --- API ---
// `busy` is here for the deploy script, not for the browser. A pipeline run
// is six passes over the whole document set, several minutes and real money,
// and recreating the container mid-run destroys it — which is exactly what a
// five-minute auto-deploy did to a live diagnostic.
// Which build is live, so a deploy can be verified and a fault can be
// attributed to a version instead of guessed at. BUILD_COMMIT is stamped in
// by the image build; the file is the fallback for a bare-metal run.
const BUILD = (() => {
  if (process.env.BUILD_COMMIT) return process.env.BUILD_COMMIT.slice(0, 12);
  try { return fs.readFileSync(path.join(root, "BUILD_COMMIT"), "utf8").trim().slice(0, 12); } catch {}
  return "unknown";
})();
const STARTED = Date.now();

/**
 * Health, in two views.
 *
 * The public one is what a deploy and a monitor need: is it up, which
 * build, is it busy with a run it would be destructive to interrupt, is
 * it shutting down. Nothing else. It used to answer with the row count of
 * every collection and whether the seeded demo accounts were live —
 * which told any passer-by how many clients the business has and that
 * the published demo passwords would work.
 *
 * The detail is the same object plus the counts, behind an admin session.
 */
app.get("/api/health", (req, res) => {
  const running = collection("agentTasks").filter((r) => r.status === "running");
  res.json({
    ok: true,
    service: "etablix",
    build: BUILD,
    startedAt: STARTED,
    uptimeSeconds: Math.round((Date.now() - STARTED) / 1000),
    busy: running.length > 0,
    shuttingDown,
  });
});

app.get("/api/health/detail", requireAuth, requireRole(ROLES.ADMIN), (req, res) => {
  const running = collection("agentTasks").filter((r) => r.status === "running");
  res.json({
    ok: true,
    service: "etablix",
    build: BUILD,
    startedAt: STARTED,
    uptimeSeconds: Math.round((Date.now() - STARTED) / 1000),
    demo: isDemoMode,
    busy: running.length > 0,
    runningAgentRuns: running.length,
    shuttingDown,
    rows: counts(),
    runPackBytes: packBytes(),
    heartbeat: heartbeatState(),
  });
});
/**
 * The anti-bot challenge for the public forms. Rate-limited, because it was
 * the one unauthenticated endpoint with no limit on it at all: a challenge is
 * cheap to issue and the proof-of-work behind it is twelve bits, so this was
 * the cheapest way to make the process do work and grow its spent-nonce map.
 * Generous against a person loading two forms in a minute.
 */
app.get("/api/human-check",
  rateLimit({ name: "human-check", windowMs: 60_000, max: 40,
    message: "Too many requests. Wait a minute and reload the page." }),
  (req, res) => res.json(issueChallenge()));
// Every external dependency is bound to its port here, once, before a route
// can ask for one. A port with nothing bound to it throws rather than falling
// back, so a missing adapter is found at startup instead of on the first
// request that needed it.
{
  const ports = bindPorts();
  if (!ports.ok) {
    console.error("[ports] " + ports.faults.join("; "));
    throw new Error("An adapter does not satisfy its port. The application will not start with a port unbound.");
  }
}

app.use("/api/auth", authRoutes);
app.use("/api/leads", leadRoutes);
app.use("/api/subcontractors", subcontractorRoutes);
app.use("/api/construx", construxRoutes);
app.use("/api/veryx", veryxRoutes);
app.use("/api/public/v1", veryxPublicRoutes); // VERYX Platform API (key-authenticated)
app.use("/api/stats", statsRoutes);
app.use("/api/files", fileRoutes);
app.use("/api/playbook", playbookRoutes); // Commercial-in-Confidence, employees only
app.use("/api/users", userRoutes); // employee account management, admin only
app.use("/api/integrations", integrationRoutes); // CONSTRUX/VERYX platform connections, admin only
app.use("/api/comms", commsRoutes); // communication event engine: catalogue, deliveries, in-app feed
app.use("/api/admin", adminRoutes); // platform administration (purge demo data), admin only
app.use("/api/automation", automationRoutes); // delivery automation: rules, runs, scheduler
app.use("/api/commercial", commercialRoutes); // Commercial OS: pricing, bids, cash-flow, EVM, retention, GTM
app.use("/api/org", orgRoutes); // organisation structure, AI-agent workforce, positions
app.use("/api/docs", docsRoutes); // document studio: invoices, applications, POs, notices
app.use("/api/agents", agentRoutes); // AI-agent workforce: provider connection, runs, approvals
app.use("/api/payments", paymentRoutes); // supplier payments: certify, verify bank, remittance
app.use("/api/engagements", engagementRoutes);
app.use("/api/reach", reachRoutes); // what the site is scoring and how many people read it, employees only
app.use("/api/clients", clientRoutes); // client engagements: portal, checklist, decisions, automatic invoicing // NDA-gated enquiries, quotes, PO award
app.use("/api/engines", engineRoutes);
app.use("/api/signals", signalRoutes); // the trigger watch: a reading queue, never a sender // the sixteen deterministic engines, without the model — internal only
app.use("/api/webhooks", webhookRoutes); // outbound subscriptions and the one signed inbound endpoint
app.use("/api/l7", l7Routes); // Level 7 controls, probed on every request — internal only, never public
app.use("/api/agentos", agentosRoutes); // The Agent OS engines, behind stored state — internal only, never public
app.use("/api/trendintel", trendintelRoutes); // Trend Intelligence: keyless signals, briefs, approved owned-surface writes — internal only, never public

app.use("/api", (req, res) => res.status(404).json({ error: "Unknown endpoint." }));

// A failing route must answer with JSON, never take the process down.
// Every 5xx also emails the team through the comms engine (throttled).
/**
 * A FAILING ROUTE ANSWERS JSON, AND SAYS NOTHING IT SHOULD NOT.
 *
 * This returned err.message for every status, 500 included. A 400 raised
 * deliberately by a route has a message written for the caller and should
 * keep it; an unexpected 500 has whatever Node put there — a filesystem path,
 * a SQLite message naming a column, the text of a failed provider call, a
 * stack-adjacent detail. That is a free map of the inside of the application,
 * handed to anybody who can make it throw.
 *
 * So: a status a route CHOSE keeps its sentence, because somebody wrote it to
 * be read. Anything 500 or above gets one fixed line, and the real error goes
 * to the log and the alert, where the people who need it are.
 */
app.use((err, req, res, next) => {
  console.error("Request error:", err);
  reportError(err, `${req.method} ${req.path}`);
  if (res.headersSent) return next(err);
  const status = Number(err.status || err.statusCode || 500);
  const chosen = Number.isInteger(status) && status >= 400 && status < 500;
  res.status(chosen ? status : 500).json({
    error: chosen ? (err.message || "That request could not be accepted.") : "Internal error.",
  });
});
process.on("unhandledRejection", (err) => {
  console.error("Unhandled rejection:", err);
  reportError(err, "unhandled rejection");
});
process.on("uncaughtException", (err) => {
  console.error("Uncaught exception:", err);
  reportError(err, "uncaught exception");
  // After an uncaught exception the process state is undefined, and a process
  // in an undefined state can still write to the store. Flush, then stop, and
  // let the supervisor start a clean one. Continuing has to be a deliberate
  // decision, never the default.
  if (process.env.ETABLIX_STAY_UP_ON_CRASH !== "1") {
    try { flush(); } catch {}
    setTimeout(() => process.exit(1), 250).unref();
  }
});

// --- Static frontends ---
// HTML/JS/CSS revalidate on every load (a cheap 304 when unchanged), so a
// deploy never leaves browsers running a stale page against a new API.
// Images and fonts may cache for a day.
const staticOpts = {
  setHeaders(res, filePath) {
    res.setHeader(
      "Cache-Control",
      /\.(html|js|mjs|css|json)$/.test(filePath) ? "no-cache" : "public, max-age=86400"
    );
  },
};
/**
 * One address per page, before anything answers.
 *
 * www to apex, http to https, no trailing slash, and the extensionless form
 * rather than the .html one. Mounted ahead of the verification handlers and
 * the view counter so a 301 is never counted as a page view and never has a
 * tag injected into it. See backend/lib/canonical-url.js for why this is in
 * the application rather than left to whichever proxy the operator installed.
 */
app.use(canonicalUrl());

/**
 * A page withdrawn on purpose answers 410, not 404.
 *
 * Mounted immediately after the canonical redirect and before anything that
 * serves a file, so a retired address never reaches the static handler. It
 * reads the retired list from content/blog/schedule.json, so retiring another
 * post in the usual way needs no change here.
 */
app.use(retiredUrls());

/**
 * Proving to a search engine that this site is ours.
 *
 * Google retired its sitemap ping in 2023, so the only way to tell Google
 * anything is Search Console, and the only way into Search Console is to prove
 * ownership. That proof is a token the engine gives you and you publish back.
 *
 * IT COMES FROM THE ENVIRONMENT rather than from a committed file, so
 * verifying is: paste one value, redeploy, press Verify. Nothing to add to the
 * repository, nothing to remember to remove, and a token rotated by the engine
 * does not need a code change. When nothing is set, none of this is mounted
 * and the site behaves exactly as before.
 *
 * Both methods each engine offers are supported, because Search Console leads
 * with the HTML tag and the file method is the one that survives a redesign.
 */
const VERIFY_TAGS = [
  ["google-site-verification", process.env.GOOGLE_SITE_VERIFICATION],
  ["msvalidate.01", process.env.BING_SITE_VERIFICATION],
  ["yandex-verification", process.env.YANDEX_VERIFICATION],
].filter(([, value]) => String(value || "").trim());

// The file method. Google hands you a filename; Bing wants a fixed XML file.
if (process.env.GOOGLE_VERIFICATION_FILE) {
  const name = path.basename(String(process.env.GOOGLE_VERIFICATION_FILE).trim());
  app.get(`/${name}`, (req, res) => res.type("html").send(`google-site-verification: ${name}`));
}
if (process.env.BING_SITE_VERIFICATION) {
  const token = String(process.env.BING_SITE_VERIFICATION).trim();
  app.get("/BingSiteAuth.xml", (req, res) =>
    res.type("application/xml").send(`<?xml version="1.0"?>\n<users>\n  <user>${token.replace(/[<>&"]/g, "")}</user>\n</users>\n`));
}

// The tag method. Only mounted when there is something to inject, so the
// normal case pays nothing for it and the static handler stays in charge.
if (VERIFY_TAGS.length) {
  const tags = VERIFY_TAGS.map(([name, value]) =>
    `<meta name="${name}" content="${String(value).trim().replace(/[<>&"]/g, "")}">`).join("\n");
  app.get(/^\/[^.]*(\.html)?$/, (req, res, next) => {
    const rel = req.path === "/" ? "index.html" : `${req.path.replace(/^\//, "").replace(/\/$/, "")}${req.path.endsWith(".html") ? "" : ".html"}`;
    const file = path.join(root, "frontend", "public", rel);
    if (!file.startsWith(path.join(root, "frontend", "public")) || !fs.existsSync(file)) return next();
    const html = fs.readFileSync(file, "utf8").replace(/<head>/i, `<head>\n${tags}`);
    res.setHeader("Cache-Control", "no-cache");
    res.type("html").send(html);
  });
}

/**
 * Count the page views, before anything serves a page.
 *
 * Here rather than at the top of the file so it never sees an API call, and
 * before the static handler so it sees the request that matters rather than
 * the stylesheet, the fonts and the two scripts that follow it. Nothing about
 * the reader is stored — see backend/lib/reach.js for exactly what a row
 * contains, which is a date, a path and a number.
 */
app.use(viewCounter({ publicDir: path.join(root, "frontend", "public") }));

/**
 * The blog index, before the static handler gets to it.
 *
 * frontend/public holds BOTH blog.html and a blog/ directory of posts, and
 * express.static resolves the directory first: a request for /blog was
 * redirected to /blog/, which has no index.html, so the blog index — the page
 * every internal link, the sitemap and the canonical all point at — answered
 * 404 while every individual post answered 200. Nothing in the markup could
 * have shown that; only asking the running server does.
 *
 * Serving it here keeps the clean /blog URL rather than conceding a trailing
 * slash or renaming the directory.
 */
app.get(["/blog", "/blog/"], (req, res) => {
  res.setHeader("Cache-Control", "no-cache");
  res.sendFile(path.join(root, "frontend", "public", "blog.html"));
});

app.use("/shared", express.static(path.join(root, "shared"), staticOpts));
app.use("/internal", express.static(path.join(root, "frontend", "internal"), staticOpts));
// redirect:false is load bearing — see the loop warning in lib/canonical-url.js
app.use(express.static(path.join(root, "frontend", "public"), { extensions: ["html"], redirect: false, ...staticOpts }));

// JSON errors for the API, plain 500 elsewhere.
app.use((err, req, res, next) => {
  console.error(err);
  reportError(err, `${req.method} ${req.path}`);
  res.status(500).json({ error: "Internal server error." });
});

const PORT = process.env.PORT || 3000;
load(); // ensure the store is seeded before accepting traffic
// A multi-pass agent run lives in the process. If the process went away
// mid-run, the run did too — say so rather than leaving it "running".
const orphaned = failOrphanedRuns();
if (orphaned) console.log(`Marked ${orphaned} interrupted agent run(s) as failed.`);
const trimmed = trimCapped();
if (trimmed) console.log(`Trimmed ${trimmed} row(s) from capped collections.`);
const swept = sweepRunPacks();
if (swept) console.log(`Removed ${swept} orphaned run pack(s) from the disk.`);
auditSecretStorage();
// API keys minted before they were hashed are brought across in place: the
// same string keeps working, the clear-text copy stops existing, and nobody
// has to rotate an integration. See migrateApiKeys in lib/veryx.js.
{
  const moved = migrateApiKeys({ collection, update });
  if (moved) console.log(`Hashed ${moved} API key(s) that were stored in plain text; they continue to work unchanged.`);
}
const imported = importLegacyTraffic(); // one counter, not two: bring the retired beacon's history across
if (imported) console.log(`Imported ${imported} page view(s) from the retired browser beacon.`);
startViewFlush(); // page-view counts accumulate in memory; write them out once a minute
startScheduler(); // delivery automation: scheduled sweeps, guardrails and the daily digest
// Reports "alive" to something that is NOT this box, so that silence is the
// alarm. Nothing on this machine can tell you the machine has stopped.
startHeartbeat({
  busy: () => {
    try { counts(); return "ok"; } catch { return "broken"; }
  },
});
const server = app.listen(PORT, () => {
  console.log(`ETABLIX running on http://localhost:${PORT}`);
  console.log(`  Public site:      http://localhost:${PORT}/`);
  console.log(`  Employee portal:  http://localhost:${PORT}/internal/login.html`);
});

// A slow or abandoned client must not hold a connection open for ever.
server.requestTimeout = Number(process.env.REQUEST_TIMEOUT_MS || 120000);
server.headersTimeout = 65000;
server.keepAliveTimeout = 61000;

/**
 * Shut down without destroying anything.
 *
 * There was no signal handling here at all. `docker stop` sends SIGTERM and
 * Node exited on the spot: in-flight requests died mid-response, background
 * pipeline work vanished, and a store write caught part-way through left a
 * truncated file the server then refused to boot from.
 *
 * Now: stop taking new connections, let what is in flight finish, mark any
 * running pipeline as interrupted so it can be resumed rather than silently
 * abandoned, flush the store, and only then exit. If a request will not
 * finish inside the grace period we exit anyway — a shutdown that hangs is
 * its own outage — but the store is always flushed first.
 */
let shuttingDown = false;
function shutdown(signal, code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  const grace = Number(process.env.SHUTDOWN_GRACE_MS || 8000);
  console.log(`[shutdown] ${signal} — closing the listener, ${grace} ms grace.`);

  server.close(() => finish("in-flight requests finished"));
  const timer = setTimeout(() => finish("grace period expired"), grace);
  timer.unref();

  let finished = false;
  function finish(why) {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    try {
      const n = failOrphanedRuns();
      if (n) console.log(`[shutdown] ${n} run(s) marked interrupted — their completed passes are saved and can be resumed.`);
    } catch (err) { console.error("[shutdown] could not mark runs interrupted:", err.message); }
    // The counts in memory are worth one line: they are the only state in
    // this process that is not already in the store.
    try {
      const v = stopViewFlush();
      if (v?.written) console.log(`[shutdown] ${v.written} page view(s) written out.`);
    } catch (err) { console.error("[shutdown] could not write page views:", err.message); }
    const f = flush();
    console.log(`[shutdown] ${why}; store ${f.ok ? "flushed and readable" : "FLUSH FAILED: " + f.error}`);
    // Checkpoint the write-ahead log and close the handle, so the files on
    // disk are a complete database rather than a database plus a journal
    // nobody has replayed.
    try { stopHeartbeat(); } catch {}
    try { closeStore(); } catch {}
    process.exit(f.ok ? code : 1);
  }
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
