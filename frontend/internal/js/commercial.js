/* ETABLIX Control Desk — Commercial OS, Delivery automation and
   Organisation panels. The playbook as working tools: calculators from
   the pricing stack, bid screening against the no-bid triggers, the
   cash-flow architecture with the exposure rule, the EVM payment gate,
   the retention ledger, the GTM account tracker, the document studio,
   and the workstream roster with its human approval boundaries. */

// app.js imports this module, so this is a cycle — safe because
// openPanel is a hoisted function declaration and is only ever called
// after both modules have finished evaluating.
import { openPanel } from "/internal/js/app.js";

const token = sessionStorage.getItem("etablix.token");

/**
 * THE CREDENTIAL THAT MAY APPEAR IN A URL, AND IT IS NOT THE SESSION TOKEN.
 *
 * A browser sends no Authorization header when a person clicks a link, so a
 * download, a document render and an email preview have to carry something in
 * the query string. What they used to carry was the session token — a full
 * twelve-hour credential for the whole API, in a URL, where it ends up in
 * proxy logs, browser history and bookmarks.
 *
 * A view token says only who the reader is, lasts fifteen minutes, and is
 * REFUSED by the API, so one lifted out of a log opens nothing. It is fetched
 * once and refreshed well inside its life; viewToken() returns the current
 * one, and the links are built from that.
 *
 * The server no longer accepts a session token in a query string at all, so
 * writing `?token=${token}` again does not quietly work.
 */
let _viewToken = "";
let _viewTokenAt = 0;
const VIEW_REFRESH_MS = 10 * 60 * 1000;

async function refreshViewToken() {
  try {
    const res = await fetch("/api/auth/view-token", { headers: { authorization: `Bearer ${token}` } });
    if (!res.ok) return "";
    const body = await res.json();
    _viewToken = body.token || "";
    _viewTokenAt = Date.now();
  } catch { /* a link will simply not open until the next attempt */ }
  return _viewToken;
}

/** The current view token, refreshed if it is getting old. */
function viewToken() {
  if (!_viewToken || Date.now() - _viewTokenAt > VIEW_REFRESH_MS) refreshViewToken();
  return _viewToken;
}

if (token) {
  await refreshViewToken();
  setInterval(refreshViewToken, VIEW_REFRESH_MS);
}

const user = JSON.parse(sessionStorage.getItem("etablix.user") || "null");

async function api(path, options = {}) {
  // FormData must set its own multipart boundary — never force JSON on it.
  const isForm = options.body instanceof FormData;
  const res = await fetch(path, {
    ...options,
    headers: {
      ...(isForm ? {} : { "Content-Type": "application/json" }),
      Authorization: `Bearer ${token}`,
      ...(options.headers || {}),
    },
  });
  if (res.status === 401) {
    sessionStorage.clear();
    (sessionStorage.setItem("etablix.after-login", location.pathname + location.search + location.hash),
   location.replace("/internal/login.html"));
    throw new Error("Session expired");
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
  return body;
}

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/**
 * A URL THAT CAME FROM SOMEWHERE ELSE, MADE SAFE TO PUT IN AN href.
 *
 * esc() stops the value breaking out of the attribute and does nothing at all
 * about what the attribute then means. Signal titles, item links and contact
 * pages are read off twenty-five external feeds, so `s.url` is a string this
 * business does not control, and `href="javascript:..."` is a perfectly
 * well-escaped attribute that runs code when somebody clicks the headline.
 *
 * The Content-Security-Policy blocks javascript: URLs today — script-src is
 * 'self' with no 'unsafe-inline' — so this is the second lock rather than the
 * first. It is worth having because the first one is a header that a future
 * change to the policy could loosen without anybody connecting the two, and
 * because the check is four lines.
 *
 * http and https only. Anything else renders as plain text, not a link.
 */
const safeUrl = (u) => {
  const s = String(u ?? "").trim();
  if (!/^https?:\/\//i.test(s)) return "";
  try { const p = new URL(s); return p.protocol === "http:" || p.protocol === "https:" ? s : ""; }
  catch { return ""; }
};
const money = (n) => "£" + Number(n || 0).toLocaleString("en-GB");
const pill = (v, cls = "") => `<span class="pill ${cls}">${esc(v)}</span>`;
const block = (title, inner) => `<div class="section-block"><h3>${title}</h3>${inner}</div>`;
const wrapT = (t) => `<div class="table-wrap">${t}</div>`;
const isAdmin = user?.role === "admin";

// =====================================================================
// COMMERCIAL OS
// =====================================================================

let cosModel = null;
let cosSection = "pricing";

const COS_SECTIONS = [
  ["pricing", "Pricing studio"],
  ["docs", "Documents"],
  ["bids", "Bid / No-bid"],
  ["cashflow", "Cash-flow desk"],
  ["evm", "EVM gate"],
  ["retention", "Retention"],
  ["gtm", "GTM accounts"],
  ["dps", "DPS pipeline"],
  ["risks", "Risk register"],
  ["gates", "Gates & set-up"],
];

export async function loadCommercial() {
  // A deep link from the playbook index names the section it wants.
  const wanted = sessionStorage.getItem("etablix.section");
  if (wanted) {
    sessionStorage.removeItem("etablix.section");
    if (COS_SECTIONS.some(([id]) => id === wanted)) cosSection = wanted;
  }
  if (!cosModel) cosModel = (await api("/api/commercial/model")).model;
  const nav = COS_SECTIONS.map(
    ([id, label]) =>
      `<button class="btn-run" data-cos-nav="${id}" style="${id === cosSection ? "background:var(--ink,#14181d);color:#fff;border-color:var(--ink,#14181d);" : ""}">${label}</button>`
  ).join(" ");
  document.getElementById("commercial-body").innerHTML =
    `<div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:18px;">${nav}</div><div id="cos-section"><p class="empty-note">Loading…</p></div>`;
  await renderCosSection();
}

async function renderCosSection() {
  const el = document.getElementById("cos-section");
  if (!el) return;
  try {
    const renderers = {
      pricing: cosPricing, docs: cosDocs, bids: cosBids, cashflow: cosCashflow, evm: cosEvm,
      retention: cosRetention, gtm: cosGtm, dps: cosDps, risks: cosRisks, gates: cosGates,
    };
    el.innerHTML = await renderers[cosSection]();
    if (cosSection === "pricing") wireCalculators();
    if (cosSection === "docs") wireDocStudio();
  } catch (err) {
    el.innerHTML = `<p class="error-note">${esc(err.message)}</p>`;
  }
}

document.addEventListener("click", (e) => {
  const nav = e.target.closest("button[data-cos-nav]");
  if (!nav) return;
  cosSection = nav.dataset.cosNav;
  loadCommercial().catch(() => {});
});

// ---------------------------------------------------------------- pricing

async function cosPricing() {
  const m = cosModel;
  await loadCarryTargets();
  const modelA = `<table><thead><tr><th>Deliverable</th><th>Indicative fee</th><th></th></tr></thead><tbody>${m.modelA.items
    .map(
      (i, idx) =>
        `<tr><td>${esc(i.deliverable)}</td><td><b>${money(i.low)} – ${money(i.high)}</b></td>
        <td><button class="btn-run" data-quote-a="${idx}" title="Opens a pre-filled fee quotation in Documents">Quote this →</button></td></tr>`
    )
    .join("")}</tbody></table>`;

  const modelB = `<table><thead><tr><th>Component</th><th>Basis</th></tr></thead><tbody>${m.modelB.components
    .map((c) => `<tr><td><b>${esc(c.component)}</b></td><td>${esc(c.basis)}</td></tr>`)
    .join("")}</tbody></table><p class="muted" style="margin-top:10px;">${esc(m.modelB.note)}</p>`;

  const bField = (id, label, value, extra = "") =>
    `<label style="display:flex;flex-direction:column;gap:3px;font-size:0.78rem;" class="muted">${label}
      <input type="number" id="${id}" min="0" ${value !== null ? `value="${value}"` : ""} ${extra} style="width:170px;font-size:0.95rem;"></label>`;
  const bCalc = `<div style="display:flex;flex-wrap:wrap;gap:14px;margin-bottom:12px;">
    ${bField("b-supplier", "Procured supplier value £", null)}
    ${bField("b-months", "Duration (months)", 12, 'min="1"')}
    ${bField("b-proc", "Procurement fee %  (3–5)", 4, 'min="3" max="5" step="0.5"')}
    ${bField("b-monthly", "Monthly management fee £", 15000)}
    ${bField("b-mob", "Mobilisation & planning fee £", 25000)}
    ${bField("b-cx", "CONSTRUX platform £ / month", 2500)}
  </div>
  <div id="b-result"></div>
  <button class="btn-block" id="b-to-quote" style="width:auto;padding:11px 22px;margin-top:12px;">Turn this into a fee proposal (QUO) →</button>`;

  const stackInputs = m.modelC.stack
    .map(
      (s) => `<label style="display:flex;flex-direction:column;gap:3px;font-size:0.78rem;" class="muted">${esc(s.component)} %
      <input type="number" data-c-stack="${s.id}" value="${s.pct}" min="0" max="20" step="0.5" style="width:150px;font-size:0.95rem;"></label>`
    )
    .join("");
  // Model C prices a percentage of supplier cost; the delivery team costs
  // people multiplied by months. Those two are unrelated, so the team is
  // priced here rather than assumed — the stack is not finished until it
  // pays for the people who have to deliver it.
  const teamRow = (role = "", fte = 1, cost = 7500) =>
    `<tr>
      <td><input data-team="role" value="${esc(role)}" placeholder="Role" style="width:100%;font-size:0.86rem;"></td>
      <td><input data-team="fte" type="number" min="0" step="0.1" value="${fte}" style="width:74px;font-size:0.86rem;"></td>
      <td><input data-team="cost" type="number" min="0" step="100" value="${cost}" style="width:108px;font-size:0.86rem;"></td>
      <td><button class="btn-run" data-team-del type="button">Remove</button></td>
    </tr>`;

  const cCalc = `<div style="display:flex;flex-wrap:wrap;gap:14px;margin-bottom:12px;align-items:end;">
    <label style="display:flex;flex-direction:column;gap:3px;font-size:0.78rem;" class="muted">Forecast direct supplier cost £
      <input type="number" id="c-direct" min="0" value="1000000" style="width:220px;font-size:0.95rem;"></label>
    <label style="display:flex;flex-direction:column;gap:3px;font-size:0.78rem;" class="muted">Programme duration (months)
      <input type="number" id="r-months" min="1" value="12" style="width:170px;font-size:0.95rem;"></label>
    ${stackInputs}
  </div><div id="c-result"></div>

  <div style="margin-top:22px;padding-top:16px;border-top:1.5px solid var(--line);">
    <h4 style="font-family:var(--font-head);font-size:0.95rem;margin-bottom:6px;">The delivery team this job needs</h4>
    <p class="muted" style="margin-bottom:12px;font-size:0.86rem;">The stack above recovers a percentage of <b>supplier cost</b>. Your team costs <b>people × months</b>, and the two are unrelated — a long or people-heavy job earns the same percentage as a short one. Enter the real team and the build-up will tell you whether it pays for itself. <b>Fully loaded monthly cost</b> is salary plus employer's NI, pension and overhead share — roughly 1.35 to 1.5 times gross, so a £70,000 manager costs about £8,000 a month, not £5,800.</p>
    <div class="table-wrap"><table style="font-size:0.88rem;">
      <thead><tr><th>Role on the project</th><th>FTE</th><th>Fully loaded £/month</th><th></th></tr></thead>
      <tbody id="r-team">${teamRow("Site services manager", 1, 8000)}${teamRow("Quantity surveyor / commercial", 0.5, 8500)}${teamRow("HSEQ support", 0.3, 7000)}</tbody>
    </table></div>
    <button class="btn-run" id="r-add" type="button" style="margin:8px 0 14px;">Add a role</button>
    <div id="r-result"></div>
  </div>

  <button class="btn-block" id="c-to-quote" style="width:auto;padding:11px 22px;margin-top:16px;">Draft this as a client price build-up (QUO) →</button>
  <p class="muted" style="margin-top:12px;">${esc(m.modelC.pricingBands)}</p>
  <p class="muted" style="margin-top:6px;">${esc(m.modelC.contingencyRule)}</p>`;




  return (
    `<div class="section-block" style="border-left:3px solid var(--danger,#c0392b);padding-left:16px;"><h3>Naming rule</h3><p class="muted">${esc(m.namingRule)}</p></div>` +
    block(m.modelA.name + " — fee bands · every row opens a ready-made quotation", wrapT(modelA) + carryHtml("a")) +
    block(m.modelB.name, wrapT(modelB)) +
    block(
      "Model B fee builder — price it, then generate the proposal",
      bCalc +
        carryHtml("b") +
        `<p class="muted" style="margin-top:14px;padding-left:14px;border-left:3px solid var(--amber,#9c7a3c);font-size:0.86rem;"><b>Why Model B does not carry the same people risk:</b> embedded site personnel are charged at cost plus agreed margin, so more people means more revenue rather than more cost. That protection only exists if the contract states <b>which roles and how many the monthly fee includes</b> — everything beyond that must be chargeable on the embedded-personnel line. £15,000 a month buys roughly one fully loaded person, not three.</p>`
    ) +
    block(m.modelC.name + " — price build-up calculator", cCalc + carryHtml("c")) +
    `<div class="section-block" style="border-left:3px solid var(--amber,#9c7a3c);padding-left:16px;"><h3>The closing discipline</h3><p class="muted">${esc(m.closingDiscipline)}</p></div>`
  );
}


/* ---------------------------------------------------------------- carry forward

   The studio used to end at a quotation, and the same client, project and fee
   were then typed again into Client engagements — twice, from the same
   numbers, with nothing checking they matched. This block ends that: the
   price it has just computed goes straight onto an engagement, and the
   engagement is almost always already there, opened by the website enquiry.
*/
let carryTargets = [];

async function loadCarryTargets() {
  try {
    const { engagements } = await api("/api/clients");
    // Only an engagement whose terms are not yet fixed. Re-pricing one that
    // has been issued to a client would change a number they have been given.
    carryTargets = engagements.filter((e) => ["enquiry", "agreed"].includes(e.stage));
  } catch { carryTargets = []; }
}

function carryHtml(id) {
  const pick = id === "a"
    ? `<select id="a-carry-idx" style="min-width:300px;font-size:0.9rem;">${cosModel.modelA.items
        .map((i, n) => `<option value="${n}">${esc(i.deliverable)} — ${money(i.low)} to ${money(i.high)}</option>`).join("")}</select>`
    : "";
  const opts = carryTargets.length
    ? carryTargets.map((e) => `<option value="${esc(e.id)}">${esc(e.reference)} — ${esc(e.client)}${e.stage === "enquiry" ? " (from the website)" : ""}</option>`).join("")
    : `<option value="">no open engagement — quote or invoice it instead</option>`;
  return `<div class="section-block" style="border-left:3px solid var(--amber,#9c7a3c);padding-left:16px;margin-top:14px;">
    <h3 style="font-size:0.95rem;margin:0 0 4px;">Carry this price forward</h3>
    <p class="muted" style="font-size:0.82rem;margin:0 0 10px;">Put the figure straight onto the engagement rather than typing it in again. An engagement marked <b>from the website</b> was opened by the enquiry form and is waiting for its terms.</p>
    <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;">
      ${pick}
      <select id="${id}-target" style="min-width:280px;font-size:0.9rem;">${opts}</select>
      <button class="btn-block" data-carry="${id}" data-act="terms" style="width:auto;padding:9px 18px;">Set as the engagement fee</button>
      <button class="btn-run" data-carry="${id}" data-act="quote">Quotation (QUO)</button>
      <button class="btn-run" data-carry="${id}" data-act="invoice">Invoice (INV)</button>
    </div>
    <p class="muted" id="${id}-carry-note" style="font-size:0.82rem;margin:9px 0 0;"></p>
  </div>`;
}

/** Jump to Documents with a pre-filled form — the calculators' output. */
async function openDocPrefill(templateId, data, lines, runId = null) {
  // The callers are no longer all inside the Commercial OS — an approved
  // agent run drafts from Organisation — so the panel has to be brought
  // to the front, and its own load waited out, or the form is filled in
  // a tab nobody is looking at and then overwritten.
  await openPanel("commercial");
  cosSection = "docs";
  await loadCommercial();
  const tpl = docTemplates.find((t) => t.id === templateId);
  if (!tpl) return;
  const holder = document.getElementById("doc-form-holder");
  holder.innerHTML = docFormHtml(tpl);
  const tbody = document.querySelector("#doc-lines tbody");
  document.getElementById("doc-add-line")?.addEventListener("click", () => tbody.insertAdjacentHTML("beforeend", lineRow()));
  const form = document.getElementById("doc-generate");
  // Where this draft came from an agent run, the run id rides on the form so
  // the finished document records which run produced it. Without it a
  // document has no provenance and nothing can say whether it is recoverable.
  if (runId) form.dataset.runId = runId;
  for (const [k, v] of Object.entries(data || {})) {
    const el = form.querySelector(`[name="${k}"]`);
    if (el) el.value = v;
  }
  for (const l of lines || []) {
    tbody.insertAdjacentHTML("beforeend", lineRow());
    const tr = tbody.lastElementChild;
    tr.querySelector('[data-line="description"]').value = l.description;
    tr.querySelector('[data-line="qty"]').value = l.qty;
    tr.querySelector('[data-line="rate"]').value = l.rate;
  }
  if (!(lines || []).length && tbody) tbody.insertAdjacentHTML("beforeend", lineRow());
  holder.scrollIntoView({ behavior: "smooth", block: "start" });
}

function wireCalculators() {
  const num = (id) => Number(document.getElementById(id)?.value) || 0;

  const bParts = () => {
    const sv = num("b-supplier");
    const months = num("b-months") || 1;
    const procPct = Math.min(5, Math.max(3, num("b-proc") || 4));
    return {
      sv, months, procPct,
      mob: num("b-mob"),
      proc: (procPct / 100) * sv,
      monthly: num("b-monthly"),
      mgmt: num("b-monthly") * months,
      cxRate: num("b-cx"),
      cx: num("b-cx") * months,
    };
  };
  const recalcB = () => {
    const p = bParts();
    const total = p.mob + p.proc + p.mgmt + p.cx;
    document.getElementById("b-result").innerHTML = `<div class="table-wrap"><table style="font-size:0.9rem;"><tbody>
       <tr><td>Mobilisation &amp; planning fee</td><td style="text-align:right;"><b>${money(p.mob)}</b></td></tr>
       <tr><td>Procurement fee — ${p.procPct}% of ${money(p.sv)} procured supplier value</td><td style="text-align:right;"><b>${money(p.proc)}</b></td></tr>
       <tr><td>Integration &amp; management — ${p.months} months × ${money(p.monthly)}</td><td style="text-align:right;"><b>${money(p.mgmt)}</b></td></tr>
       <tr><td>CONSTRUX platform &amp; reporting — ${p.months} months × ${money(p.cxRate)}</td><td style="text-align:right;"><b>${money(p.cx)}</b></td></tr>
       <tr><td style="border-top:2px solid currentColor;"><b>Total ETABLIX fee</b> <span class="muted">(excl. embedded personnel &amp; closeout — scoped at appointment)</span></td><td style="border-top:2px solid currentColor;text-align:right;"><b>${money(total)}</b></td></tr>
       </tbody></table></div>${p.sv ? "" : '<p class="muted" style="margin-top:6px;">Enter the procured supplier value above and every line updates live.</p>'}`;
  };

  const cRows = () => {
    const direct = num("c-direct");
    const rows = cosModel.modelC.stack.map((s) => {
      const pct = Number(document.querySelector(`[data-c-stack="${s.id}"]`)?.value) || 0;
      return { ...s, pct, value: (pct / 100) * direct };
    });
    return { direct, rows, addPct: rows.reduce((a, r) => a + r.pct, 0), total: direct + rows.reduce((a, r) => a + r.value, 0) };
  };
  const recalcC = () => {
    const { direct, rows, addPct, total } = cRows();
    document.getElementById("c-result").innerHTML = `<div class="table-wrap"><table>
      <thead><tr><th>Component</th><th>Rate</th><th>Amount</th><th>What it pays for</th></tr></thead><tbody>
      <tr><td><b>Direct supplier and labour costs</b></td><td>100%</td><td><b>${money(direct)}</b></td><td class="muted">The audited base</td></tr>
      ${rows.map((r) => `<tr><td>${esc(r.component)}</td><td>${r.pct}%</td><td><b>${money(r.value)}</b></td><td class="muted">${esc(r.pays)}</td></tr>`).join("")}
      <tr><td><b>Contract value</b></td><td><b>+${addPct}%</b></td><td><b>${money(total)}</b></td><td></td></tr>
      </tbody></table></div>`;
  };


  // --- does this price survive delivery? --------------------------------
  // The stack recovers a percentage of supplier cost; the team costs
  // people multiplied by months. Where those disagree the panel does not
  // just warn — each way out is costed, and the one that changes the
  // price is a button.
  const teamCost = () => {
    let monthly = 0;
    let heads = 0;
    for (const tr of document.querySelectorAll("#r-team tr")) {
      const fte = Number(tr.querySelector('[data-team="fte"]')?.value) || 0;
      const cost = Number(tr.querySelector('[data-team="cost"]')?.value) || 0;
      monthly += fte * cost;
      heads += fte;
    }
    return { monthly, heads };
  };

  /** The live verdict, so the QUO button can refuse to quote a losing price silently. */
  let cVerdict = { short: 0, neededPct: 0 };

  const recalcR = () => {
    const el = document.getElementById("r-result");
    if (!el) return;
    const { monthly, heads } = teamCost();
    const months = Number(document.getElementById("r-months")?.value) || 1;
    const cost = monthly * months;

    const { direct, rows, addPct } = cRows();
    const pmRow = rows.find((r) => /integration|management/i.test(r.component)) || rows[0];
    const recovered = pmRow ? pmRow.value : 0;
    const margin = recovered - cost;
    const neededPct = direct > 0 ? (cost / direct) * 100 : 0;
    cVerdict = { short: Math.max(0, -margin), neededPct };

    const caveat =
      '<p class="muted" style="font-size:0.83rem;margin-top:10px;">This compares people against the project management &amp; integration component only. Contingency, overhead and profit sit on top and are <b>not</b> available to fund the delivery team.</p>';

    if (margin >= 0) {
      el.innerHTML = `<div style="border-left:3px solid var(--success);padding:10px 0 10px 14px;">
          <b>This price survives delivery.</b>
          <div style="margin-top:6px;font-size:0.9rem;">
            ${heads.toFixed(1)} FTE at ${money(monthly)} a month over ${months} months costs <b>${money(cost)}</b>.
            The ${pmRow ? pmRow.pct : 0}% project management &amp; integration component recovers <b>${money(recovered)}</b>.
            <span style="color:var(--success);font-weight:700;">Covered, with ${money(margin)} of headroom.</span>
          </div>
        </div>${caveat}`;
      return;
    }

    // Each way out, costed.
    const maxMonths = monthly > 0 ? recovered / monthly : 0;
    const affordableMonthly = months > 0 ? Math.round(recovered / months) : 0;
    const avgPerFte = heads > 0 ? monthly / heads : 0;
    const affordableFte = avgPerFte > 0 ? affordableMonthly / avgPerFte : 0;
    const newAddPct = addPct - (pmRow ? pmRow.pct : 0) + neededPct;

    el.innerHTML = `<div style="border-left:3px solid var(--danger);padding:10px 0 10px 14px;">
        <b>This price does not survive delivery.</b>
        <div style="margin-top:6px;font-size:0.9rem;">
          ${heads.toFixed(1)} FTE at ${money(monthly)} a month over ${months} months costs <b>${money(cost)}</b>.
          The ${pmRow ? pmRow.pct : 0}% project management &amp; integration component recovers only <b>${money(recovered)}</b>.
          <span style="color:var(--danger);font-weight:700;">Short by ${money(-margin)} — this job is priced to lose money on people.</span>
        </div>
      </div>
      <div class="table-wrap" style="margin-top:14px;"><table style="font-size:0.89rem;">
        <thead><tr><th style="width:150px;">Way out</th><th>What it takes</th><th style="width:190px;"></th></tr></thead>
        <tbody>
          <tr><td><b>Price it there</b></td>
            <td>Project management &amp; integration at <b>${neededPct.toFixed(1)}%</b> instead of ${pmRow ? pmRow.pct : 0}%, taking the total addition to <b>${newAddPct.toFixed(1)}%</b> and the contract value to <b>${money(direct * (1 + newAddPct / 100))}</b>.</td>
            <td><button class="btn-run" id="r-apply" type="button" ${pmRow ? "" : "disabled"}>Apply ${neededPct.toFixed(1)}% to the stack</button></td></tr>
          <tr><td><b>Shorten the programme</b></td>
            <td>This stack pays for this team for <b>${maxMonths.toFixed(1)} months</b>, not ${months}. Anything beyond that is unfunded.</td>
            <td><button class="btn-run" id="r-shorten" type="button">Set duration to ${Math.floor(maxMonths)} months</button></td></tr>
          <tr><td><b>Cut the team</b></td>
            <td>At ${months} months the stack affords <b>${money(affordableMonthly)}</b> a month — about <b>${affordableFte.toFixed(1)} FTE</b> at your current mix, against the ${heads.toFixed(1)} entered.</td>
            <td><span class="muted" style="font-size:0.82rem;">Adjust the FTE above and this updates.</span></td></tr>
          <tr><td><b>Decline</b></td>
            <td>A job that cannot be priced to cover its own delivery team is a no-bid, not a stretch. Screen it properly.</td>
            <td><a class="btn-run" href="/internal/index.html#commercial/bids" style="text-decoration:none;display:inline-block;">Screen on Bid / No-bid →</a></td></tr>
        </tbody></table></div>${caveat}`;

    document.getElementById("r-apply")?.addEventListener("click", () => {
      const input = document.querySelector(`[data-c-stack="${pmRow.id}"]`);
      if (!input) return;
      input.value = Math.ceil(neededPct * 10) / 10;
      recalcC();
      recalcR();
    });
    document.getElementById("r-shorten")?.addEventListener("click", () => {
      const el2 = document.getElementById("r-months");
      if (!el2) return;
      el2.value = Math.max(1, Math.floor(maxMonths));
      recalcR();
    });
  };

  // Model C's team table lives inside the Model C block now, so every
  // input in that block recalculates both the stack and the verdict.
  document.getElementById("r-add")?.addEventListener("click", () => {
    document.getElementById("r-team")?.insertAdjacentHTML("beforeend", `<tr>
      <td><input data-team="role" value="" placeholder="Role" style="width:100%;font-size:0.86rem;"></td>
      <td><input data-team="fte" type="number" min="0" step="0.1" value="1" style="width:74px;font-size:0.86rem;"></td>
      <td><input data-team="cost" type="number" min="0" step="100" value="7500" style="width:108px;font-size:0.86rem;"></td>
      <td><button class="btn-run" data-team-del type="button">Remove</button></td></tr>`);
    recalcR();
  });
  document.getElementById("r-team")?.addEventListener("click", (e) => {
    if (!e.target.closest("[data-team-del]")) return;
    e.target.closest("tr")?.remove();
    recalcR();
  });
  document.getElementById("r-team")?.addEventListener("input", recalcR);
  document.getElementById("r-months")?.addEventListener("input", recalcR);

  ["b-supplier", "b-months", "b-proc", "b-monthly", "b-mob", "b-cx"].forEach((id) =>
    document.getElementById(id)?.addEventListener("input", recalcB));
  document.getElementById("c-direct")?.addEventListener("input", () => { recalcC(); recalcR(); });
  document.querySelectorAll("[data-c-stack]").forEach((i) => i.addEventListener("input", () => { recalcC(); recalcR(); }));
  recalcB();
  recalcC();
  recalcR();

  /* One reader for all three builders, so the studio and the engagement can
     never disagree about what a job was priced at. */
  const carryPrice = (kind) => {
    if (kind === "a") {
      const item = cosModel.modelA.items[Number(document.getElementById("a-carry-idx")?.value || 0)];
      const rate = Math.round((item.low + item.high) / 2 / 100) * 100;
      return { model: "A", deliverable: item.id, fee: rate, monthlyFee: 0,
        label: item.deliverable, modelName: "Model A — Advisory",
        assumptions: "Fixed fee for the defined deliverable. Client-supplied information relied upon as provided.",
        lines: [{ description: `${item.deliverable} — fixed fee`, qty: 1, rate }] };
    }
    if (kind === "b") {
      const p = bParts();
      return { model: "B", deliverable: "integrator", fee: 0,
        monthlyFee: Math.round(p.monthly + p.cxRate),
        mobilisationFee: Math.round(p.mob), platformFee: Math.round(p.cxRate),
        label: "Management Integrator appointment", modelName: "Model B — Management Integrator",
        assumptions: `Based on a procured supplier value of ${money(p.sv)} over ${p.months} months. Supplier contracts remain with the client.`,
        lines: [
          { description: "Mobilisation and planning fee (fixed)", qty: 1, rate: p.mob },
          { description: `Procurement fee — ${p.procPct}% of procured supplier value`, qty: 1, rate: Math.round(p.proc) },
          { description: "Monthly integration and management fee", qty: p.months, rate: p.monthly },
          { description: "CONSTRUX platform and reporting (per month)", qty: p.months, rate: p.cxRate },
        ] };
    }
    const { direct, rows, total } = cRows();
    const months = Number(document.getElementById("r-months")?.value) || 1;
    return { model: "C", deliverable: "prime", fee: 0,
      // The engagement record needs a monthly figure for a recurring model.
      // This is the contract value spread over the programme — a working
      // number, not a payment schedule; the client's is set by the contract.
      monthlyFee: Math.round(total / Math.max(1, months)),
      label: "Prime Service Contractor appointment", modelName: "Model C — Prime Service Contractor",
      assumptions: "Transparent price build-up on forecast direct supplier cost. Contingency is held against a joint risk register and drawn only through the change process.",
      lines: [
        { description: "Direct supplier and labour costs (forecast, audited base)", qty: 1, rate: direct },
        ...rows.map((r) => ({ description: `${r.component} — ${r.pct}% on direct cost`, qty: 1, rate: Math.round(r.value) })),
      ] };
  };

  document.querySelectorAll("button[data-carry]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const kind = btn.dataset.carry, act = btn.dataset.act;
      const note = document.getElementById(`${kind}-carry-note`);
      const p = carryPrice(kind);
      if (act === "quote" || act === "invoice") {
        return openDocPrefill(act === "quote" ? "quotation" : "invoice",
          { model: p.modelName, assumptions: p.assumptions, project: p.label }, p.lines);
      }
      const id = document.getElementById(`${kind}-target`)?.value;
      if (!id) { note.textContent = "There is no open engagement to price. Quote it, or open the engagement first."; return; }
      btn.disabled = true;
      try {
        const out = await api(`/api/clients/${id}/terms`, { method: "POST", body: JSON.stringify({
          deliverable: p.deliverable, model: p.model, fee: p.fee, monthlyFee: p.monthlyFee,
          mobilisationFee: p.mobilisationFee || 0, platformFee: p.platformFee || 0 }) });
        const e = out.engagement;
        note.innerHTML = `<b>${esc(e.reference)} — ${esc(e.client)}</b> is now ${esc(e.modelName)} at ` +
          `${p.model === "A" ? money(p.fee) : money(p.monthlyFee) + " per month"}. It is ready for its portal in Client engagements.`;
        await loadCarryTargets();
      } catch (err) { note.textContent = err.message; }
      finally { btn.disabled = false; }
    })
  );

  // Model A rows → a ready-made quotation in Documents.
  document.querySelectorAll("button[data-quote-a]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const item = cosModel.modelA.items[Number(btn.dataset.quoteA)];
      openDocPrefill(
        "quotation",
        { project: item.deliverable, model: "Model A — Advisory", assumptions: "Fixed fee for the defined deliverable. Client-supplied information relied upon as provided. Site visits, travel and expenses included within the UK mainland. Excludes statutory fees and third-party design." },
        [{ description: `${item.deliverable} — fixed fee`, qty: 1, rate: Math.round((item.low + item.high) / 2 / 100) * 100 }]
      );
    })
  );

  // Model B builder → the full fee proposal, lines carried over.
  document.getElementById("b-to-quote")?.addEventListener("click", () => {
    const p = bParts();
    openDocPrefill(
      "quotation",
      { model: "Model B — Management Integrator", assumptions: `Based on a procured supplier value of ${money(p.sv)} over ${p.months} months. Supplier contracts remain with the client. Embedded site personnel at cost + agreed margin and the demobilisation fee are scoped at appointment. Fees exclude VAT.` },
      [
        { description: "Mobilisation and planning fee (fixed)", qty: 1, rate: p.mob },
        { description: `Procurement fee — ${p.procPct}% of procured supplier value`, qty: 1, rate: Math.round(p.proc) },
        { description: "Monthly integration and management fee", qty: p.months, rate: p.monthly },
        { description: "CONSTRUX platform and reporting (per month)", qty: p.months, rate: p.cxRate },
      ]
    );
  });

  // Model C stack → the transparent price build-up as a client document.
  document.getElementById("c-to-quote")?.addEventListener("click", () => {
    if (cVerdict.short > 0) {
      const go = confirm(
        `This build-up is short by ${money(cVerdict.short)} against the delivery team you have entered — ` +
          `the project management & integration component would need to be ${cVerdict.neededPct.toFixed(1)}% to cover it.\n\n` +
          `Quote it anyway?`
      );
      if (!go) return;
    }
    const { direct, rows } = cRows();
    openDocPrefill(
      "quotation",
      { model: "Model C — Prime Service Contractor", assumptions: "Transparent price build-up on forecast direct supplier cost. Contingency is held against a joint risk register with a defined drawdown process; unused contingency is returned or shared per the agreed mechanism. Subject to the mobilisation advance and rolling-reserve provisions. Excludes VAT." },
      [
        { description: "Direct supplier and labour costs (forecast, audited base)", qty: 1, rate: direct },
        ...rows.map((r) => ({ description: `${r.component} — ${r.pct}% on direct cost`, qty: 1, rate: Math.round(r.value) })),
      ]
    );
  });
}

// ------------------------------------------------------------------- docs

let docTemplates = [];

async function cosDocs() {
  const [{ templates }, { documents }, billingRes] = await Promise.all([
    api("/api/docs/templates"),
    api("/api/docs"),
    api("/api/docs/billing").catch(() => null),
  ]);
  docTemplates = templates;

  const picker = templates
    .map((t) => `<button class="btn-run" data-doc-tpl="${t.id}" style="text-align:left;display:block;width:100%;margin-bottom:6px;"><b>${esc(t.name)}</b> <span class="muted">(${t.prefix})</span><br><span class="muted" style="font-weight:400;">${esc(t.description)}</span></button>`)
    .join("");

  /**
   * Whether a document may go out yet. Only the diagnostic carries a
   * promised date, so everything else is simply blank rather than
   * pretending to a discipline it does not have.
   */
  /**
   * The release state, and the one way to change it.
   *
   * The pill said the report was held and stopped there, so the only route to
   * an early release was the API — which meant in practice there was no
   * route, and "how do I get the banner off" had no answer a person could
   * click. The button is here rather than on the rendered document because
   * this is the register: the decision belongs next to the record of it.
   */
  const releaseCell = (d) => {
    const r = d.release;
    if (d.earlyRelease) {
      return `${pill("Released early", "approved")}<div class="muted" style="font-size:0.7rem;">by ${esc(d.earlyRelease.by)}${
        d.earlyRelease.workingDaysEarly ? ` · ${d.earlyRelease.workingDaysEarly} working day(s) early` : ""
      }</div>`;
    }
    if (!r) return '<span class="muted">—</span>';
    const cls = r.severity === "alert" ? "alert" : r.severity === "ok" ? "approved" : "warning";
    const warn = r.assured === false
      ? '<div class="muted" style="font-size:0.7rem;color:var(--danger,#c0392b);">bank holidays unknown for this year — check by hand</div>'
      : "";
    const release = r.state === "held" && d.template === "diagnostic"
      ? `<div style="margin-top:5px;"><button class="btn-run" data-doc-release="${d.id}" data-doc-number="${esc(d.number)}" data-doc-days="${r.days}" data-doc-due="${esc(r.dueDate || "")}" title="Issue before the promised date. A reason is required and is recorded in the ledger.">Release early</button></div>`
      : "";
    return `${pill(r.label, cls)}${warn}${release}`;
  };

  /**
   * A pack is issued as separate files, so the register offers them.
   *
   * The tenderer's estimator opens the pricing schedule and their bid manager
   * opens the instructions — two people, two documents. Handing both one
   * bound PDF and telling them which pages to read is how a pack gets priced
   * against the wrong revision.
   */
  const partLinks = (d) => {
    if (!d.parts) return "";
    return `<div style="margin-top:6px;font-size:0.72rem;line-height:1.9;">${d.parts
      .map((p) => p.empty
        ? `<span class="muted" title="This part is empty and must not be issued">${p.part}. ${esc(p.label)} — not produced</span>`
        : `<a href="/api/docs/${d.id}/render?part=${p.part}&token=${encodeURIComponent(viewToken())}" target="_blank" rel="noopener">${p.part}. ${esc(p.label)}</a>`)
      .join("<br>")}</div>`;
  };

  const registry = documents.length
    ? wrapT(`<table><thead><tr><th>Number</th><th>Type</th><th>Party</th><th>Title</th><th>Value</th><th>Release</th><th>Issued</th><th></th></tr></thead><tbody>${documents
        .map(
          (d) => `<tr><td><b>${esc(d.number)}</b></td><td>${esc(d.templateName)}</td><td>${esc(d.party)}</td><td class="muted">${esc(d.title)}</td><td>${d.total ? money(d.total) : "—"}</td><td>${releaseCell(d)}</td><td class="muted">${new Date(d.createdAt).toLocaleDateString("en-GB")} · ${esc(d.issuedBy)}</td>
          <td style="white-space:nowrap;"><a class="btn-run" style="text-decoration:none;display:inline-block;" href="/api/docs/${d.id}/render?token=${encodeURIComponent(viewToken())}" target="_blank" rel="noopener">${d.parts ? "Open whole" : "Open"}</a> <a class="btn-run" style="text-decoration:none;display:inline-block;" href="/api/docs/${d.id}/render?sample=1&token=${encodeURIComponent(viewToken())}" target="_blank" rel="noopener" title="Watermarked SAMPLE, no issue date and no delivery dates — for showing a prospect the shape of the deliverable. It does NOT anonymise the content.">Sample</a>${isAdmin ? ` <button class="btn-run" data-doc-del="${d.id}" data-doc-number="${esc(d.number)}" data-doc-run="${d.runId ? 1 : 0}" title="${d.runId ? "Recoverable: an agent run backs this document" : "NOT recoverable: no agent run behind this document"}">Delete</button>` : ""}${partLinks(d)}</td></tr>`
        )
        .join("")}</tbody></table>`)
    : '<p class="empty-note">No documents generated yet — pick a template above. Every generated document is numbered and registered here.</p>';

  const b = billingRes?.billing || {};
  const billingForm = `<form id="doc-billing" class="team-form" style="flex-wrap:wrap;">
      <input name="accountName" value="${esc(b.accountName || "")}" placeholder="Account name">
      <input name="bankName" value="${esc(b.bankName || "")}" placeholder="Bank">
      <input name="sortCode" value="${esc(b.sortCode || "")}" placeholder="Sort code">
      <input name="accountNumber" value="${esc(b.accountNumber || "")}" placeholder="Account number">
      <input name="vatNumber" value="${esc(b.vatNumber || "")}" placeholder="VAT number (when registered)">
      <input name="paymentTermsDays" type="number" value="${b.paymentTermsDays || 14}" min="1" max="90" placeholder="Terms (days)" style="max-width:110px;">
      <button class="btn-block" type="submit" style="width:auto;padding:11px 18px;" ${isAdmin ? "" : "disabled title='Administrator only'"}>Save</button>
    </form><p class="muted" style="margin-top:6px;">Bank details print on invoices and applications. Stored server-side; administrator edits only.</p>`;

  return (
    block("Generate a document", `<div style="max-width:640px;">${picker}</div><div id="doc-form-holder" style="margin-top:14px;"></div>`) +
    block("Document register — everything issued, numbered", registry) +
    block("Billing settings", billingForm)
  );
}

function docFormHtml(tpl) {
  const field = (f) => {
    if (f.type === "lines") {
      return `<div class="section-block"><h3>${esc(f.label)}</h3>
        <table id="doc-lines" style="width:100%;font-size:0.9rem;"><thead><tr><th style="text-align:left;">Description</th><th style="width:90px;">Qty</th><th style="width:130px;">Rate / value £</th><th style="width:36px;"></th></tr></thead>
        <tbody></tbody></table>
        <button type="button" class="btn-run" id="doc-add-line" style="margin-top:8px;">+ Add line</button></div>`;
    }
    const req = f.required ? "required" : "";
    if (f.type === "textarea") return `<div style="margin-bottom:10px;"><label class="muted" style="font-size:0.8rem;">${esc(f.label)}</label><textarea name="${f.name}" ${req} style="width:100%;min-height:70px;padding:10px 12px;border:1.5px solid var(--line);border-radius:7px;font-family:inherit;font-size:0.9rem;"></textarea></div>`;
    if (f.type === "select") {
      const opts = (f.options || []).map((o, i) => `<option value="${esc(o)}">${esc((f.labels || f.options)[i])}</option>`).join("");
      return `<div style="margin-bottom:10px;"><label class="muted" style="font-size:0.8rem;">${esc(f.label)}</label><br><select name="${f.name}">${opts}</select></div>`;
    }
    return `<div style="margin-bottom:10px;"><label class="muted" style="font-size:0.8rem;">${esc(f.label)}</label><br><input name="${f.name}" type="${f.type}" ${req} placeholder="${esc(f.placeholder || "")}" style="min-width:280px;"></div>`;
  };
  return `<form id="doc-generate" data-template="${tpl.id}" class="section-block" style="border:1.5px solid var(--amber,#9c7a3c);border-radius:10px;padding:18px 20px;">
    <h3>${esc(tpl.name)}</h3>
    ${tpl.fields.map(field).join("")}
    <button class="btn-block" type="submit" style="width:auto;padding:12px 24px;">Generate ${esc(tpl.prefix)} document</button>
    <div class="login-error" id="doc-error" style="margin-top:10px;"></div>
  </form>`;
}

const lineRow = () =>
  `<tr><td><input data-line="description" style="width:100%;"></td><td><input data-line="qty" type="number" value="1" min="0" step="0.01" style="width:80px;"></td><td><input data-line="rate" type="number" min="0" step="0.01" style="width:120px;"></td><td><button type="button" class="btn-run" data-line-del>×</button></td></tr>`;

function wireDocStudio() {
  document.querySelectorAll("button[data-doc-tpl]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const tpl = docTemplates.find((t) => t.id === btn.dataset.docTpl);
      document.getElementById("doc-form-holder").innerHTML = docFormHtml(tpl);
      const tbody = document.querySelector("#doc-lines tbody");
      if (tbody) {
        tbody.insertAdjacentHTML("beforeend", lineRow());
        document.getElementById("doc-add-line").addEventListener("click", () => tbody.insertAdjacentHTML("beforeend", lineRow()));
      }
      document.getElementById("doc-form-holder").scrollIntoView({ behavior: "smooth", block: "start" });
    })
  );
}

document.addEventListener("click", (e) => {
  if (e.target.closest("[data-line-del]")) e.target.closest("tr").remove();
});

document.addEventListener("submit", async (e) => {
  const form = e.target.closest("#doc-generate");
  if (!form) return;
  e.preventDefault();
  const errEl = document.getElementById("doc-error");
  errEl.classList.remove("show");
  const data = {};
  for (const el of form.querySelectorAll("input[name], textarea[name], select[name]")) data[el.name] = el.value;
  data.lines = [...form.querySelectorAll("#doc-lines tbody tr")].map((tr) => ({
    description: tr.querySelector('[data-line="description"]')?.value || "",
    qty: tr.querySelector('[data-line="qty"]')?.value,
    rate: tr.querySelector('[data-line="rate"]')?.value,
  }));
  try {
    const { document: doc } = await api("/api/docs/generate", {
      method: "POST",
      body: JSON.stringify({ template: form.dataset.template, data, runId: form.dataset.runId || null }),
    });
    window.open(`/api/docs/${doc.id}/render?token=${encodeURIComponent(viewToken())}`, "_blank");
    cosSection = "docs";
    renderCosSection();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.add("show");
  }
});

document.addEventListener("submit", async (e) => {
  const form = e.target.closest("#doc-billing");
  if (!form) return;
  e.preventDefault();
  try {
    const body = Object.fromEntries([...form.querySelectorAll("input[name]")].map((i) => [i.name, i.value]));
    await api("/api/docs/billing", { method: "PUT", body: JSON.stringify(body) });
    alert("Billing settings saved.");
  } catch (err) {
    alert(err.message);
  }
});

document.addEventListener("click", async (e) => {
  const rel = e.target.closest("button[data-doc-release]");
  if (rel) {
    // The reason is the whole point. It goes on the document row and into the
    // append-only ledger, so the decision is defensible later — which is
    // exactly what a client asking "why did this arrive early" needs.
    const reason = prompt(
      `Issue ${rel.dataset.docNumber} ${rel.dataset.docDays} working day(s) before the promised date` +
      `${rel.dataset.docDue ? ` of ${rel.dataset.docDue}` : ""}?\n\n` +
      `Give the reason — at least a sentence. It is recorded against your name in the ledger ` +
      `and kept on the document, and the client sees none of it.\n\n` +
      `Issuing early without a reason tells a client the days they bought were padding.`,
      ""
    );
    if (reason === null) return;
    if (reason.trim().length < 15) {
      alert("A sentence, please. The reason is the record — 15 characters is the minimum.");
      return;
    }
    try {
      await api(`/api/docs/${rel.dataset.docRelease}/release`, { method: "POST", json: { reason: reason.trim() } });
      renderCosSection();
    } catch (err) {
      alert(err.message);
    }
    return;
  }

  const del = e.target.closest("button[data-doc-del]");
  if (!del) return;
  // The old wording said only that the number is not reused, which reads as
  // "this is tidy-up". It is not: for a numbered client deliverable this is
  // the only way one leaves the register, and until now it left no trace at
  // all. So the prompt says what is actually at stake, and the reply says
  // whether the run behind it can redraft it for nothing.
  const recoverable = del.dataset.docRun === "1";
  if (!confirm(
    `Remove ${del.dataset.docNumber || "this document"} from the register?\n\n` +
    `The number is not reused, and the deletion is recorded against your name in the ledger.\n\n` +
    (recoverable
      ? "The agent run behind it survives, so it can be drafted again at no cost."
      : "There is NO agent run behind it, so it cannot be drafted again. This is the only copy.")
  )) return;
  try {
    const out = await api(`/api/docs/${del.dataset.docDel}`, { method: "DELETE" });
    if (out?.note) alert(`${out.number} removed.\n\n${out.note}`);
    renderCosSection();
  } catch (err) {
    alert(err.message);
  }
});

// ------------------------------------------------------------------- bids

async function cosBids() {
  const { opportunities, triggers } = await api("/api/commercial/opportunities");
  const vPill = (v) =>
    v === "BID" ? pill("BID", "approved") : v === "NO-BID" ? pill("NO-BID", "declined") : pill("BLOCKED BY PRIME GATES", "");
  const cards = opportunities.length
    ? opportunities
        .map(
          (o) => `<div class="section-block" data-opp="${o.id}">
          <h3>${esc(o.name)} <span class="muted" style="font-weight:400;">· ${esc(o.client || "—")} · Model ${o.model}${o.value ? " · " + money(o.value) : ""}</span> ${vPill(o.verdict)}</h3>
          <p class="muted" style="margin:4px 0 10px;">Tick any trigger that applies — a single tick is a NO-BID. Screened by ${esc(o.screenedBy || "—")}.</p>
          <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(340px,1fr));gap:6px;">
            ${triggers.map((t) => `<label style="display:flex;gap:8px;font-size:0.86rem;align-items:flex-start;"><input type="checkbox" data-opp-trigger="${t.id}" data-opp-id="${o.id}" ${o.triggers?.[t.id] ? "checked" : ""} style="margin-top:3px;">${esc(t.text)}</label>`).join("")}
          </div>
          ${o.verdict === "BLOCKED-BY-GATES" ? `<p class="muted" style="margin-top:10px;color:var(--amber,#9c7a3c);"><b>Model C:</b> ${o.missingGates.length} of 6 prime-bid gates incomplete — see Gates &amp; set-up. Prime is bid only through the gates.</p>` : ""}
          ${isAdmin ? `<button class="btn-run" data-opp-del="${o.id}" style="margin-top:10px;">Delete</button>` : ""}
        </div>`
        )
        .join("")
    : '<p class="empty-note">No opportunities screened yet — every bid decision starts here.</p>';

  return (
    block(
      "Screen a new opportunity",
      `<form id="opp-form" class="team-form" style="flex-wrap:wrap;">
        <input name="name" required placeholder="Opportunity — e.g. Substation compound, NE England" style="flex:2;">
        <input name="client" placeholder="Client">
        <select name="model"><option value="A">Model A — Advisory</option><option value="B" selected>Model B — Integrator</option><option value="C">Model C — Prime</option></select>
        <input name="value" type="number" min="0" placeholder="Est. value £">
        <button class="btn-block" type="submit" style="width:auto;padding:12px 20px;">Screen it</button>
      </form>`
    ) + cards
  );
}

document.addEventListener("submit", async (e) => {
  const form = e.target.closest("#opp-form");
  if (!form) return;
  e.preventDefault();
  try {
    await api("/api/commercial/opportunities", {
      method: "POST",
      body: JSON.stringify({ name: form.name.value, client: form.client.value, model: form.model.value, value: form.value.value }),
    });
    renderCosSection();
  } catch (err) {
    alert(err.message);
  }
});

document.addEventListener("change", async (e) => {
  const cb = e.target.closest("input[data-opp-trigger]");
  if (!cb) return;
  const card = cb.closest("[data-opp]");
  const triggers = {};
  card.querySelectorAll("input[data-opp-trigger]").forEach((i) => (triggers[i.dataset.oppTrigger] = i.checked));
  try {
    await api(`/api/commercial/opportunities/${cb.dataset.oppId}`, { method: "PATCH", body: JSON.stringify({ triggers }) });
    renderCosSection();
  } catch (err) {
    alert(err.message);
  }
});

document.addEventListener("click", async (e) => {
  const del = e.target.closest("button[data-opp-del]");
  if (!del) return;
  if (!confirm("Delete this screened opportunity?")) return;
  await api(`/api/commercial/opportunities/${del.dataset.oppDel}`, { method: "DELETE" }).catch((err) => alert(err.message));
  renderCosSection();
});

// --------------------------------------------------------------- cash-flow

async function cosCashflow() {
  const m = cosModel;
  const { valuations, cycle } = await api("/api/commercial/valuations");

  const advCalc = `<div class="team-form" style="flex-wrap:wrap;">
      <input type="number" id="adv-m1" placeholder="Forecast Month-1 supplier spend £" min="0" style="flex:1.5;">
      <input type="number" id="adv-mob" placeholder="Mobilisation fee £" min="0">
      <input type="number" id="adv-mgmt" placeholder="Month-1 management fee £" min="0">
      <input type="number" id="adv-early" placeholder="Early procurement commitments £" min="0">
      <input type="number" id="adv-cont" placeholder="Early-risk contingency £" min="0">
      <select id="adv-vat"><option value="0.2">Standard VAT 20%</option><option value="0">Reverse charge / no VAT</option></select>
    </div>
    <div id="adv-result" class="muted" style="margin-top:8px;"></div>
    <p class="muted" style="margin-top:10px;"><b>Before any supplier PO:</b> ${esc(m.cashflow.preconditions)}</p>`;

  const stepChip = (v, s) => {
    const done = v.steps?.[s.id]?.done;
    return `<button class="btn-run" data-val-step="${s.id}" data-val-id="${v.id}" title="${esc(s.label)}${done ? ` — done by ${esc(v.steps[s.id].by)}` : ""}" style="${done ? "background:var(--ok,#1f9d61);color:#fff;border-color:var(--ok,#1f9d61);" : ""}">${esc(s.label.split(" — ")[0])}</button>`;
  };
  const amount = (v, k, label) =>
    `<label style="font-size:0.78rem;" class="muted">${label}<br><input type="number" data-val-amount="${k}" data-val-id="${v.id}" value="${v[k] || 0}" min="0" style="width:150px;"></label>`;

  const rows = valuations.length
    ? valuations
        .map(
          (v) => `<div class="section-block">
        <h3>${esc(v.project)} <span class="muted" style="font-weight:400;">· ${v.month}</span>
        ${v.exposureOk ? pill("EXPOSURE OK", "approved") : pill("EXPOSURE BREACH", "declined")}
        ${v.reserveOk ? pill("RESERVE OK", "approved") : pill("RESERVE SHORT", "declined")}</h3>
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin:10px 0;">${cycle.map((s) => stepChip(v, s)).join("")}</div>
        <div style="display:flex;flex-wrap:wrap;gap:14px;align-items:end;">
          ${amount(v, "reserveHeld", "Cash reserve held £")}
          ${amount(v, "forecastNext", "Next month forecast committed £")}
          ${amount(v, "committedExposure", "Committed supplier exposure £")}
          ${amount(v, "receivables", "Confirmed receivables (inv-grade) £")}
          <span class="muted" style="font-size:0.82rem;">Cover: <b>${money(v.cover)}</b></span>
        </div>
      </div>`
        )
        .join("")
    : '<p class="empty-note">No valuation cycles yet — open one per project per month; the exposure rule is checked live and by the automation engine.</p>';

  return (
    block("Mobilisation advance calculator", advCalc) +
    block(
      "Open a monthly valuation cycle",
      `<form id="val-form" class="team-form">
        <input name="project" required placeholder="Project" style="flex:2;">
        <input name="month" required placeholder="Month (YYYY-MM)" pattern="\\d{4}-\\d{2}">
        <button class="btn-block" type="submit" style="width:auto;padding:12px 20px;">Open cycle</button>
      </form>
      <p class="muted" style="margin-top:8px;">${esc(m.cashflow.legal)}</p>
      <p class="muted" style="margin-top:6px;"><b>The exposure rule:</b> ${esc(m.cashflow.exposureRule)}</p>
      <p class="muted" style="margin-top:6px;"><b>Tax mechanics:</b> ${esc(m.cashflow.tax)}</p>`
    ) +
    rows
  );
}

document.addEventListener("submit", async (e) => {
  const form = e.target.closest("#val-form");
  if (!form) return;
  e.preventDefault();
  try {
    await api("/api/commercial/valuations", { method: "POST", body: JSON.stringify({ project: form.project.value, month: form.month.value }) });
    renderCosSection();
  } catch (err) {
    alert(err.message);
  }
});

document.addEventListener("click", async (e) => {
  const chip = e.target.closest("button[data-val-step]");
  if (!chip) return;
  const done = !chip.style.background.includes("var(--ok") && !chip.style.backgroundColor;
  try {
    await api(`/api/commercial/valuations/${chip.dataset.valId}`, {
      method: "PATCH",
      body: JSON.stringify({ step: chip.dataset.valStep, done: !chip.title.includes("done by") }),
    });
    renderCosSection();
  } catch (err) {
    alert(err.message);
  }
});

document.addEventListener("change", async (e) => {
  const inp = e.target.closest("input[data-val-amount]");
  if (!inp) return;
  try {
    await api(`/api/commercial/valuations/${inp.dataset.valId}`, {
      method: "PATCH",
      body: JSON.stringify({ [inp.dataset.valAmount]: inp.value }),
    });
    renderCosSection();
  } catch (err) {
    alert(err.message);
  }
});

document.addEventListener("input", (e) => {
  if (!["adv-m1", "adv-mob", "adv-mgmt", "adv-early", "adv-cont", "adv-vat"].includes(e.target.id)) return;
  const g = (id) => Number(document.getElementById(id)?.value) || 0;
  const net = g("adv-m1") + g("adv-mob") + g("adv-mgmt") + g("adv-early") + g("adv-cont");
  const vat = net * (Number(document.getElementById("adv-vat")?.value) || 0);
  document.getElementById("adv-result").innerHTML = net
    ? `Mobilisation advance to invoice before any supplier order: <b>${money(net + vat)}</b> <span class="muted">(net ${money(net)}${vat ? ` + VAT ${money(vat)}` : " — reverse charge / no VAT"})</span>`
    : "";
});

// -------------------------------------------------------------------- EVM

async function cosEvm() {
  const { records, rule, applicationContents } = await api("/api/commercial/evm");
  const table = records.length
    ? wrapT(`<table><thead><tr><th>Project</th><th>Supplier</th><th>Period</th><th>PV</th><th>EV</th><th>AC</th><th>SPI</th><th>CPI</th><th>Gate</th><th>Evidence</th>${isAdmin ? "<th></th>" : ""}</tr></thead><tbody>${records
        .map(
          (r) => `<tr><td>${esc(r.project)}</td><td><b>${esc(r.supplier)}</b></td><td>${r.period}</td>
          <td>${money(r.pv)}</td><td>${money(r.ev)}</td><td>${money(r.ac)}</td>
          <td><b>${r.spi ?? "—"}</b></td><td><b>${r.cpi ?? "—"}</b></td>
          <td>${r.gate === "pass" ? pill("PAY", "approved") : pill("REVIEW", "declined")}</td>
          <td class="muted">${esc(r.evidence || "—")}</td>
          ${isAdmin ? `<td><button class="btn-run" data-evm-del="${r.id}">Delete</button></td>` : ""}</tr>`
        )
        .join("")}</tbody></table>`)
    : '<p class="empty-note">No EVM positions yet. Suppliers are paid on Earned Value — enter each supplier\'s PV / EV / AC per period and the gate decides.</p>';
  return (
    block(
      "Record a supplier EVM position",
      `<form id="evm-form" class="team-form" style="flex-wrap:wrap;">
        <input name="project" required placeholder="Project">
        <input name="supplier" required placeholder="Supplier">
        <input name="period" required placeholder="Period (YYYY-MM)" pattern="\\d{4}-\\d{2}" style="max-width:140px;">
        <input name="pv" type="number" required min="0" placeholder="Planned value £">
        <input name="ev" type="number" required min="0" placeholder="Earned value £">
        <input name="ac" type="number" required min="0" placeholder="Actual cost £">
        <input name="evidence" placeholder="Evidence — measures, milestones, photos ref" style="flex:2;">
        <button class="btn-block" type="submit" style="width:auto;padding:12px 20px;">Assess</button>
      </form>
      <p class="muted" style="margin-top:8px;">${esc(rule)}</p>`
    ) +
    block("EVM positions — the payment gate", table) +
    block("Monthly supplier application must contain", `<p class="muted">${applicationContents.map(esc).join(" · ")}</p>`)
  );
}

document.addEventListener("submit", async (e) => {
  const form = e.target.closest("#evm-form");
  if (!form) return;
  e.preventDefault();
  try {
    const body = Object.fromEntries([...form.querySelectorAll("input[name]")].map((i) => [i.name, i.value]));
    await api("/api/commercial/evm", { method: "POST", body: JSON.stringify(body) });
    renderCosSection();
  } catch (err) {
    alert(err.message);
  }
});

document.addEventListener("click", async (e) => {
  const del = e.target.closest("button[data-evm-del]");
  if (!del) return;
  await api(`/api/commercial/evm/${del.dataset.evmDel}`, { method: "DELETE" }).catch((err) => alert(err.message));
  renderCosSection();
});

// --------------------------------------------------------------- retention

async function cosRetention() {
  const { retentions, rule } = await api("/api/commercial/retentions");
  const table = retentions.length
    ? wrapT(`<table><thead><tr><th>Project / supplier</th><th>Contract</th><th>Certified</th><th>Held</th><th>Instrument</th><th>PC release (2.5%)</th><th>Final release (2.5%)</th></tr></thead><tbody>${retentions
        .map(
          (r) => `<tr><td>${esc(r.project)}<div class="muted"><b>${esc(r.supplier)}</b></div></td>
          <td>${money(r.contractValue)}</td><td>${money(r.certifiedToDate)}</td><td><b>${money(r.retentionHeld)}</b></td>
          <td>${esc(r.instrument)}</td>
          <td>${r.pcReleased ? pill("Released", "approved") : `<button class="btn-run" data-ret-release="pcReleased" data-ret-id="${r.id}">Release ${money(r.trancheValue)}</button>`}</td>
          <td>${r.finalReleased ? pill("Released", "approved") : `<button class="btn-run" data-ret-release="finalReleased" data-ret-id="${r.id}">Release ${money(r.trancheValue)}</button>${r.defectsEndDate ? `<div class="muted" style="font-size:0.72rem;">defects end ${esc(r.defectsEndDate)}</div>` : ""}`}</td></tr>`
        )
        .join("")}</tbody></table>`)
    : '<p class="empty-note">No retention positions held yet.</p>';
  return (
    block(
      "Open a retention position",
      `<form id="ret-form" class="team-form" style="flex-wrap:wrap;">
        <input name="project" required placeholder="Project">
        <input name="supplier" required placeholder="Supplier">
        <input name="contractValue" type="number" min="0" required placeholder="Supplier contract value £">
        <input name="certifiedToDate" type="number" min="0" placeholder="Certified to date £">
        <select name="instrument">${cosModel.retention.alternatives.map((a) => `<option ${a === "Cash retention" ? "selected" : ""}>${esc(a)}</option>`).join("")}</select>
        <input name="defectsEndDate" type="date" title="Defects period end">
        <button class="btn-block" type="submit" style="width:auto;padding:12px 20px;">Add</button>
      </form>
      <p class="muted" style="margin-top:8px;">${esc(rule.rule)} Prefer alternatives — ${rule.alternatives.slice(0, 6).map(esc).join(", ")} — and reduced or zero retention for proven framework suppliers. ${esc(rule.check)}</p>`
    ) + block("Retention ledger — 5% capped, 2.5% + 2.5% releases computed", table)
  );
}

document.addEventListener("submit", async (e) => {
  const form = e.target.closest("#ret-form");
  if (!form) return;
  e.preventDefault();
  try {
    const body = Object.fromEntries([...form.querySelectorAll("input[name],select[name]")].map((i) => [i.name, i.value]));
    await api("/api/commercial/retentions", { method: "POST", body: JSON.stringify(body) });
    renderCosSection();
  } catch (err) {
    alert(err.message);
  }
});

document.addEventListener("click", async (e) => {
  const rel = e.target.closest("button[data-ret-release]");
  if (!rel) return;
  if (!confirm("Certify this retention tranche for release? Verify defects status first.")) return;
  try {
    await api(`/api/commercial/retentions/${rel.dataset.retId}`, { method: "PATCH", body: JSON.stringify({ [rel.dataset.retRelease]: true }) });
    renderCosSection();
  } catch (err) {
    alert(err.message);
  }
});

// -------------------------------------------------------------------- GTM

async function cosGtm() {
  const { accounts, stages, kpis } = await api("/api/commercial/accounts");
  const m = cosModel.gtm;
  const kpiRow = `<div class="kpis">
    <div class="kpi accent"><b>${kpis.total} / ${kpis.target}</b><span>Named accounts</span></div>
    <div class="kpi"><b>${kpis.inConversation}</b><span>In conversation</span></div>
    <div class="kpi"><b>${kpis.proposalsThisMonth} / 2</b><span>Proposals this month (target 2)</span></div>
    <div class="kpi green"><b>${kpis.clients}</b><span>Clients won</span></div>
    <div class="kpi"><b>${kpis.overdueActions}</b><span>Overdue next actions</span></div>
  </div>`;
  const stageSel = (a) =>
    `<select data-acc-stage="${a.id}">${stages.map((s) => `<option value="${s}" ${s === a.stage ? "selected" : ""}>${s.replace(/_/g, " ")}</option>`).join("")}</select>`;
  const table = accounts.length
    ? wrapT(`<table><thead><tr><th>Account</th><th>Contact</th><th>Relationship</th><th>Stage</th><th>Next action</th><th>Owner</th>${isAdmin ? "<th></th>" : ""}</tr></thead><tbody>${accounts
        .map(
          (a) => `<tr><td><b>${esc(a.company)}</b><div class="muted">${esc(a.sector || "")}</div></td>
          <td>${esc(a.contact || "—")}<div class="muted">${esc(a.contactRole || "")}</div></td>
          <td class="muted">${esc(a.relationship || "—")}</td>
          <td>${stageSel(a)}</td>
          <td><input data-acc-action="${a.id}" value="${esc(a.nextAction || "")}" placeholder="Next action" style="width:170px;"><br><input type="date" data-acc-date="${a.id}" value="${esc(a.nextActionDate || "")}" style="margin-top:4px;"></td>
          <td class="muted">${esc(a.owner)}</td>
          ${isAdmin ? `<td><button class="btn-run" data-acc-del="${a.id}">Delete</button></td>` : ""}</tr>`
        )
        .join("")}</tbody></table>`)
    : '<p class="empty-note">The account list is the market — add the first named account. Target: 20–30 people who already know the pain.</p>';
  return (
    kpiRow +
    block(
      "Add a named account",
      `<form id="acc-form" class="team-form" style="flex-wrap:wrap;">
        <input name="company" required placeholder="Company" style="flex:1.4;">
        <input name="contact" placeholder="Contact name">
        <input name="contactRole" placeholder="Their role">
        <input name="sector" placeholder="Sector">
        <input name="relationship" placeholder="Relationship — e.g. GEV alumni, EPC supply chain">
        <button class="btn-block" type="submit" style="width:auto;padding:12px 20px;">Add account</button>
      </form>
      <p class="muted" style="margin-top:8px;"><b>The thesis:</b> ${esc(m.thesis)}</p>
      <p class="muted" style="margin-top:6px;"><b>Cadence:</b> ${esc(m.cadence)}</p>`
    ) +
    block("Named accounts", table) +
    block("The asset stack — each asset's GTM job", wrapT(`<table><tbody>${m.assets.map((a) => `<tr><td style="white-space:nowrap;"><b>${esc(a.asset)}</b></td><td class="muted">${esc(a.role)}</td></tr>`).join("")}</tbody></table>`)) +
    block("24-month phases", wrapT(`<table><tbody>${m.phases.map((p) => `<tr><td style="white-space:nowrap;"><b>${esc(p.phase)}</b></td><td class="muted">${esc(p.target)}</td></tr>`).join("")}</tbody></table>`))
  );
}

document.addEventListener("submit", async (e) => {
  const form = e.target.closest("#acc-form");
  if (!form) return;
  e.preventDefault();
  try {
    const body = Object.fromEntries([...form.querySelectorAll("input[name]")].map((i) => [i.name, i.value]));
    await api("/api/commercial/accounts", { method: "POST", body: JSON.stringify(body) });
    renderCosSection();
  } catch (err) {
    alert(err.message);
  }
});

document.addEventListener("change", async (e) => {
  const stage = e.target.closest("select[data-acc-stage]");
  const action = e.target.closest("input[data-acc-action]");
  const date = e.target.closest("input[data-acc-date]");
  const el = stage || action || date;
  if (!el) return;
  const id = stage?.dataset.accStage || action?.dataset.accAction || date?.dataset.accDate;
  const body = stage ? { stage: stage.value } : action ? { nextAction: action.value } : { nextActionDate: date.value };
  try {
    await api(`/api/commercial/accounts/${id}`, { method: "PATCH", body: JSON.stringify(body) });
    if (stage) renderCosSection();
  } catch (err) {
    alert(err.message);
  }
});

document.addEventListener("click", async (e) => {
  const del = e.target.closest("button[data-acc-del]");
  if (!del) return;
  if (!confirm("Delete this account from the tracker?")) return;
  await api(`/api/commercial/accounts/${del.dataset.accDel}`, { method: "DELETE" }).catch((err) => alert(err.message));
  renderCosSection();
});

// ------------------------------------------------------------------- risks

async function cosRisks() {
  const { risks } = await api("/api/commercial/risks");
  const table = wrapT(`<table><thead><tr><th>Top risk</th><th>Mitigation</th><th>Owner</th><th>Status</th></tr></thead><tbody>${risks
    .map(
      (r) => `<tr><td><b>${esc(r.risk)}</b></td><td class="muted">${esc(r.mitigation)}</td><td>${esc(r.owner)}</td>
      <td><select data-risk-status="${r.id}">${["open", "mitigated", "closed"].map((s) => `<option ${s === r.status ? "selected" : ""}>${s}</option>`).join("")}</select></td></tr>`
    )
    .join("")}</tbody></table>`);
  return (
    block("Enterprise risk register", table) +
    block(
      "Add a risk",
      `<form id="erisk-form" class="team-form" style="flex-wrap:wrap;">
        <input name="risk" required placeholder="Risk" style="flex:1.5;">
        <input name="mitigation" placeholder="Mitigation" style="flex:2;">
        <input name="owner" placeholder="Owner">
        <button class="btn-block" type="submit" style="width:auto;padding:12px 20px;">Add</button>
      </form>`
    )
  );
}

document.addEventListener("submit", async (e) => {
  const form = e.target.closest("#erisk-form");
  if (!form) return;
  e.preventDefault();
  try {
    const body = Object.fromEntries([...form.querySelectorAll("input[name]")].map((i) => [i.name, i.value]));
    await api("/api/commercial/risks", { method: "POST", body: JSON.stringify(body) });
    renderCosSection();
  } catch (err) {
    alert(err.message);
  }
});

document.addEventListener("change", async (e) => {
  const sel = e.target.closest("select[data-risk-status]");
  if (!sel) return;
  await api(`/api/commercial/risks/${sel.dataset.riskStatus}`, { method: "PATCH", body: JSON.stringify({ status: sel.value }) }).catch((err) => alert(err.message));
});

// ------------------------------------------------------------------- gates

async function cosGates() {
  const [{ gates }, { workstreams }] = await Promise.all([api("/api/commercial/gates"), api("/api/commercial/setup")]);
  const done = gates.filter((g) => g.done).length;
  const gateRows = gates
    .map(
      (g) => `<label style="display:flex;gap:10px;align-items:flex-start;padding:8px 0;border-bottom:1px solid var(--line);font-size:0.9rem;">
      <input type="checkbox" data-gate="${g.id}" ${g.done ? "checked" : ""} style="margin-top:3px;">
      <span>${esc(g.text)}${g.done ? ` <span class="muted" style="font-size:0.75rem;">— passed by ${esc(g.by)} ${new Date(g.at).toLocaleDateString("en-GB")}</span>` : ""}</span></label>`
    )
    .join("");
  const setup = workstreams
    .map((w) => {
      const wDone = w.items.filter((i) => i.done).length;
      return `<details ${wDone < w.items.length ? "" : ""} style="margin-bottom:8px;"><summary style="cursor:pointer;font-weight:600;">${esc(w.workstream)} <span class="muted">· ${wDone}/${w.items.length}</span></summary>
      ${w.items.map((i) => `<label style="display:flex;gap:10px;align-items:flex-start;padding:6px 0 6px 16px;font-size:0.88rem;"><input type="checkbox" data-setup="${i.id}" ${i.done ? "checked" : ""} style="margin-top:3px;"><span>${esc(i.text)}${i.done ? ` <span class="muted" style="font-size:0.75rem;">— ${esc(i.by)}</span>` : ""}</span></label>`).join("")}</details>`;
    })
    .join("");
  return (
    block(`Prime-bid gates — ${done}/6 passed ${done === 6 ? pill("PRIME UNLOCKED", "approved") : pill("PRIME LOCKED", "")}`, gateRows + `<p class="muted" style="margin-top:10px;">All six gates must pass before the first Prime Service Contractor bid. The bid screen enforces this automatically on Model C opportunities.</p>`) +
    block("Company set-up checklist", setup)
  );
}

document.addEventListener("change", async (e) => {
  const gate = e.target.closest("input[data-gate]");
  const setup = e.target.closest("input[data-setup]");
  if (!gate && !setup) return;
  try {
    if (gate) await api(`/api/commercial/gates/${gate.dataset.gate}`, { method: "PATCH", body: JSON.stringify({ done: gate.checked }) });
    else await api(`/api/commercial/setup/${setup.dataset.setup}`, { method: "PATCH", body: JSON.stringify({ done: setup.checked }) });
  } catch (err) {
    alert(err.message);
    renderCosSection();
  }
});

// =====================================================================
// AUTOMATION
// =====================================================================

export async function loadAutomation() {
  const s = await api("/api/automation");
  const badge = document.getElementById("automation-badge");
  if (badge) badge.innerHTML = s.config.enabled ? pill("ACTIVE", "approved") : pill("PAUSED", "declined");

  const fmt = (ts) => (ts ? new Date(ts).toLocaleString("en-GB") : "—");
  const kpis = `<div class="kpis">
    <div class="kpi ${s.config.enabled ? "green" : ""}"><b>${s.config.enabled ? "ON" : "OFF"}</b><span>Engine</span></div>
    <div class="kpi"><b>${s.config.intervalMin}m</b><span>Sweep interval</span></div>
    <div class="kpi"><b>${fmt(s.lastRunAt)}</b><span>Last run</span></div>
    <div class="kpi accent"><b>${fmt(s.nextRunAt)}</b><span>Next run</span></div>
  </div>`;

  const controls = isAdmin
    ? `<div class="team-form" style="margin-bottom:14px;">
        <button class="btn-run" id="auto-toggle">${s.config.enabled ? "Pause engine" : "Start engine"}</button>
        <input type="number" id="auto-interval" min="15" max="1440" value="${s.config.intervalMin}" style="max-width:110px;" title="Minutes between sweeps">
        <button class="btn-run" id="auto-interval-save">Set interval</button>
        <button class="btn-block" id="auto-run" style="width:auto;padding:11px 20px;">Run a sweep now</button>
      </div>`
    : '<p class="muted" style="margin-bottom:14px;">Rule changes and manual runs are administrator actions.</p>';

  const rules = wrapT(`<table><thead><tr><th>Rule</th><th>What it does</th><th>Status</th></tr></thead><tbody>${s.rules
    .map(
      (r) => `<tr><td><b>${esc(r.name)}</b></td><td class="muted">${esc(r.description)}</td>
      <td>${isAdmin ? `<select data-auto-rule="${r.id}"><option value="on" ${r.enabled ? "selected" : ""}>enabled</option><option value="off" ${r.enabled ? "" : "selected"}>disabled</option></select>` : r.enabled ? pill("enabled", "approved") : pill("disabled", "")}</td></tr>`
    )
    .join("")}</tbody></table>`);

  const runs = s.runs.length
    ? wrapT(`<table><thead><tr><th>When</th><th>Trigger</th><th>Checks</th><th>Findings fired</th></tr></thead><tbody>${s.runs
        .map(
          (r) => `<tr><td class="muted" style="white-space:nowrap;">${fmt(r.createdAt)}</td><td>${pill(r.trigger, r.trigger === "manual" ? "approved" : "")}</td>
          <td class="muted" style="font-size:0.8rem;">${(r.checks || []).map(esc).join("<br>")}</td>
          <td>${(r.findings || []).length ? r.findings.map((f) => `<div>${esc(f)}</div>`).join("") : '<span class="muted">nothing to raise</span>'}</td></tr>`
        )
        .join("")}</tbody></table>`)
    : '<p class="empty-note">No sweeps recorded yet — the first runs about 90 seconds after the server starts.</p>';

  document.getElementById("automation-body").innerHTML =
    kpis + controls + block("Rules — every finding fires a real catalogued event", rules) + block("Run log", runs);

  if (isAdmin) {
    document.getElementById("auto-toggle")?.addEventListener("click", async () => {
      await api("/api/automation/config", { method: "PATCH", body: JSON.stringify({ enabled: !s.config.enabled }) }).catch((err) => alert(err.message));
      loadAutomation();
    });
    document.getElementById("auto-interval-save")?.addEventListener("click", async () => {
      await api("/api/automation/config", { method: "PATCH", body: JSON.stringify({ intervalMin: document.getElementById("auto-interval").value }) }).catch((err) => alert(err.message));
      loadAutomation();
    });
    document.getElementById("auto-run")?.addEventListener("click", async (e) => {
      e.target.disabled = true;
      e.target.textContent = "Sweeping…";
      try {
        await api("/api/automation/run", { method: "POST" });
      } catch (err) {
        alert(err.message);
      }
      loadAutomation();
    });
  }
}

document.addEventListener("change", async (e) => {
  const sel = e.target.closest("select[data-auto-rule]");
  if (!sel) return;
  await api(`/api/automation/rules/${sel.dataset.autoRule}`, { method: "PATCH", body: JSON.stringify({ enabled: sel.value === "on" }) }).catch((err) => alert(err.message));
});

// =====================================================================
// ORGANISATION
// =====================================================================

export async function loadOrganisation() {
  const [org, agentsRes, veryxLink, construxLink] = await Promise.all([
    api("/api/org"),
    api("/api/agents").catch(() => ({ provider: { connected: false }, agents: [], runs: [] })),
    api("/api/veryx/link").catch(() => ({ connected: false })),
    api("/api/construx/link").catch(() => ({ connected: false })),
  ]);
  const provider = agentsRes.provider || { connected: false };
  const agentForms = Object.fromEntries((agentsRes.agents || []).map((a) => [a.id, a.fields]));

  const list = (items) => `<ul style="margin:6px 0 0;padding-left:18px;font-size:0.88rem;line-height:1.6;">${items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>`;

  const coreCards = org.leanCore
    .map(
      (r) => `<div class="section-block">
      <h3>${esc(r.title)} ${r.holder ? pill(r.holder, "approved") : ""} <span class="muted" style="font-weight:400;font-size:0.78rem;">· ${esc(r.employment)}</span></h3>
      <p class="muted" style="margin:4px 0 8px;">${esc(r.purpose)}</p>
      <details><summary style="cursor:pointer;font-size:0.85rem;font-weight:600;">Responsibilities</summary>${list(r.responsibilities)}</details>
      <details><summary style="cursor:pointer;font-size:0.85rem;font-weight:600;color:var(--amber,#9c7a3c);">System-supported functions</summary>${list(r.aiSupported)}</details>
      <details><summary style="cursor:pointer;font-size:0.85rem;font-weight:600;">Human — never delegated</summary>${list(r.humanRetained)}</details>
    </div>`
    )
    .join("");

  const backingPill = (b) => {
    if (b === "engine") return pill("ENGINE · LIVE", "approved");
    if (b === "veryx") return veryxLink.connected ? pill("VERYX · CONNECTED", "approved") : pill("VERYX · connect key", "");
    if (b === "construx") return construxLink.connected ? pill("CONSTRUX · CONNECTED", "approved") : pill("CONSTRUX · awaiting token", "");
    return provider.connected ? pill("ENGINE · LIVE", "approved") : pill("ENGINE · connect key", "");
  };

  // No model identifier in the pill. Which engine runs the work is a supplier
  // relationship, not a status — and this line is visible to every internal
  // user, not just the administrator who configured it. The administrator can
  // still see and change the model: it is the value of the input beside this.
  const providerStatus = provider.connected
    ? pill("CONNECTED", "approved")
    : provider.lastTest && !provider.lastTest.ok
      ? pill("FAILED", "declined")
      : pill("Not connected", "");
  const providerBlock = `
    ${isAdmin ? `<form id="ai-provider-form" class="team-form" style="flex-wrap:wrap;">
      <b style="font-family:var(--font-head);min-width:90px;align-self:center;">Production engine</b>
      <input name="apiKey" type="password" placeholder="${provider.keyPreview ? `Key saved (${esc(provider.keyPreview)}) — paste to replace` : "Paste Anthropic API key (sk-ant-…)"}" autocomplete="off" style="flex:2;">
      <input name="model" value="${esc(provider.model || "claude-opus-5")}" placeholder="Model" style="max-width:190px;">
      <button class="btn-block" type="submit" style="width:auto;padding:11px 18px;">Save &amp; test</button>
      <span style="align-self:center;">${providerStatus}</span>
    </form>` : `<p>Production engine: ${providerStatus}</p>`}
    ${provider.lastTest ? `<p class="muted" style="margin:6px 0 0;">${esc(provider.lastTest.summary)}</p>` : ""}
    <p class="muted" style="margin:8px 0 0;">One key powers every agent. An administrator creates it at <b>console.anthropic.com</b> → API keys and pastes it here — stored server-side only, never shown again in full, exactly like the platform keys. Every run lands in the approval queue below: a named human approves or rejects before anything is acted on.</p>`;

  const runFormHtml = (a) => {
    const fields = agentForms[a.id] || [];
    if (!fields.length) return "";
    return `<details style="margin-top:10px;"><summary style="cursor:pointer;font-weight:700;font-size:0.88rem;color:var(--amber,#9c7a3c);">▶ Run this agent now</summary>
      <form data-agent-run="${a.id}" style="margin-top:10px;">
        <input name="__title" placeholder="Name this run — e.g. 'Chesterfield welfare package quotes'" style="width:100%;margin-bottom:8px;">
        ${fields
          .map((f) =>
            f.type === "text"
              ? `<input name="${f.name}" ${f.required ? "required" : ""} placeholder="${esc(f.label)}" style="width:100%;margin-bottom:8px;">`
              : f.type === "date"
              ? `<label class="muted" style="font-size:0.8rem;">${esc(f.label)}${f.required ? " *" : ""}</label><br><input name="${f.name}" type="date" ${f.required ? "required" : ""} style="margin-bottom:8px;">`
              : f.type === "select"
              ? `<label class="muted" style="font-size:0.8rem;">${esc(f.label)}${f.required ? " *" : ""}</label><br><select name="${f.name}" ${f.required ? "required" : ""} style="margin-bottom:8px;">${(f.options || []).map((o, i) => `<option value="${esc(o)}">${esc((f.labels || f.options)[i])}</option>`).join("")}</select>`
              : `<label class="muted" style="font-size:0.8rem;">${esc(f.label)}${f.required ? " *" : ""}</label><textarea name="${f.name}" ${f.required ? "required" : ""} style="width:100%;min-height:90px;padding:10px 12px;border:1.5px solid var(--line);border-radius:7px;font-family:inherit;font-size:0.88rem;margin-bottom:8px;"></textarea>`
          )
          .join("")}
        <label class="muted" style="font-size:0.8rem;">Or upload the source documents — PDF, Word, text, and drawings or programme prints as PDF or image. Written documents are read in full; drawings and Gantt prints are shown to the agent as pages to look at, because their content is the layout rather than the labels. Up to 20 files, 25&nbsp;MB each.</label>
        <input type="file" name="__documents" multiple accept=".pdf,.docx,.txt,.md,.csv,.json,.png,.jpg,.jpeg,.webp" style="width:100%;border:1.5px dashed var(--line);padding:10px;border-radius:7px;margin-bottom:8px;">
        <button class="btn-block" type="submit" style="width:auto;padding:11px 22px;" ${provider.connected ? "" : "disabled"}>${provider.connected ? "Run workstream" : "Connect the production engine first"}</button>
        <span class="login-error" data-agent-error style="display:block;margin-top:8px;"></span>
      </form>
      <div data-agent-output="${a.id}"></div>
    </details>`;
  };

  const agentCards = org.agents
    .map(
      (a) => `<div class="section-block">
      <h3>${esc(a.name)} ${a.backing.map(backingPill).join(" ")}</h3>
      <p class="muted" style="margin:4px 0 8px;">${esc(a.desk)}</p>
      <details><summary style="cursor:pointer;font-size:0.85rem;font-weight:600;">Inputs</summary>${list(a.inputs)}</details>
      <details><summary style="cursor:pointer;font-size:0.85rem;font-weight:600;">Outputs</summary>${list(a.outputs)}</details>
      <p style="font-size:0.85rem;margin-top:8px;border-left:3px solid var(--danger,#c0392b);padding-left:10px;"><b>Approval boundary:</b> ${esc(a.boundary)}</p>
      ${runFormHtml(a)}
    </div>`
    )
    .join("");

  const runStatusPill = (s) =>
    s === "approved"
      ? pill("approved", "approved")
      : s === "rejected"
        ? pill("rejected", "declined")
        : s === "running"
          ? pill("running", "warning")
          : s === "failed"
            ? pill("failed", "alert")
            : pill("awaiting approval", "");
  const runsTable = (agentsRes.runs || []).length
    ? wrapT(`<table><thead><tr><th>When</th><th>Agent</th><th>Run</th><th>By</th><th>Status</th><th></th></tr></thead><tbody>${agentsRes.runs
        .map(
          (r) => `<tr><td class="muted" style="white-space:nowrap;">${new Date(r.createdAt).toLocaleString("en-GB")}</td>
          <td>${esc(r.agentName)}</td><td><b>${esc(r.title)}</b><div class="muted" style="font-size:0.78rem;">${esc(r.preview || "")}…</div></td>
          <td class="muted">${esc(r.runBy)}${r.decidedBy ? `<div style="font-size:0.72rem;">decided: ${esc(r.decidedBy)}</div>` : ""}</td>
          <td>${runStatusPill(r.status)}</td>
          <td style="white-space:nowrap;"><button class="btn-run" data-run-open="${r.id}">Open</button>${isAdmin ? ` <button class="btn-run" data-run-del="${r.id}">Delete</button>` : ""}</td></tr>`
        )
        .join("")}</tbody></table>`)
    : '<p class="empty-note">No agent runs yet — run any agent above and its output arrives here for a named human to approve or reject.</p>';
  const runsBlock = `${runsTable}<div id="agent-run-viewer"></div>`;

  const matrix = wrapT(`<table><thead><tr><th>Function</th><th>System replacement potential</th><th>Human control required</th></tr></thead><tbody>${org.aiMatrix
    .map(([f, p, h]) => `<tr><td>${esc(f)}</td><td><b>${esc(p)}</b></td><td class="muted">${esc(h)}</td></tr>`)
    .join("")}</tbody></table>`);

  const separation = wrapT(`<table><thead><tr><th>Decision</th><th>Responsible owner</th></tr></thead><tbody>${org.separation
    .map(([d, o]) => `<tr><td>${esc(d)}</td><td><b>${esc(o)}</b></td></tr>`)
    .join("")}</tbody></table>`);

  const models = org.deliveryModelLimits
    .map((m) => `<div class="section-block"><h3>${esc(m.model)}</h3><p class="muted" style="margin:2px 0 6px;">${esc(m.line)}</p><p style="font-size:0.88rem;margin:0 0 6px;"><b>Team:</b> ${esc(m.team)}</p><p class="muted" style="font-size:0.85rem;"><b>System:</b> ${esc(m.ai)}</p></div>`)
    .join("");

  const hiring = org.hiringSequence
    .map((h) => `<details style="margin-bottom:8px;"><summary style="cursor:pointer;font-weight:600;">${esc(h.stage)}</summary>${list(h.actions)}</details>`)
    .join("");

  const fractional = wrapT(`<table><thead><tr><th>Resource</th><th>Arrangement</th><th>Boundary</th></tr></thead><tbody>${org.fractional
    .map((f) => `<tr><td><b>${esc(f.title)}</b></td><td class="muted">${esc(f.arrangement)}</td><td class="muted">${esc(f.note)}</td></tr>`)
    .join("")}</tbody></table>`);

  const contractFunded = wrapT(`<table><thead><tr><th>Role</th><th>Appointed when</th><th>Owns</th></tr></thead><tbody>${org.contractFunded
    .map((c) => `<tr><td><b>${esc(c.title)}</b></td><td class="muted">${esc(c.trigger)}</td><td class="muted">${esc(c.summary)}</td></tr>`)
    .join("")}</tbody></table>`);

  const mature = org.matureOrg
    .map((d) => `<details style="margin-bottom:8px;"><summary style="cursor:pointer;font-weight:600;">${esc(d.directorate)}</summary>${list(d.positions)}</details>`)
    .join("");

  document.getElementById("organisation-body").innerHTML =
    `<p style="border-left:3px solid var(--amber,#9c7a3c);padding-left:12px;font-size:0.92rem;">${esc(org.principle)}</p>` +
    block("Launch core — four people, system-amplified", coreCards) +
    block("Production engine — one connection powers every workstream", providerBlock) +
    block(`The workstream roster — ${org.agents.length} workstreams, each inside an approval boundary`, agentCards) +
    block("Agent runs — the approval queue", runsBlock) +
    block("Fractional professional assurance", fractional) +
    block("Contract-funded appointments — recruited against secured work, priced into the contract", contractFunded) +
    block("What the system genuinely replaces — and what humans always keep", matrix) +
    block("Non-negotiable separation of accountability", separation) +
    block("Delivery-model limits", models) +
    block("Hiring sequence", hiring) +
    block("Every permanent appointment must pass at least one test", list(org.appointmentTests) +
      `<p class="muted" style="margin-top:10px;"><b>Safe operating principle:</b> ${org.operatingPrinciple.map(esc).join(" · ")}</p>`) +
    block("The mature organisation — the growth map, not the payroll", mature);
}

// --- AI provider connection (admin) ---

document.addEventListener("submit", async (e) => {
  const form = e.target.closest("#ai-provider-form");
  if (!form) return;
  e.preventDefault();
  const btn = form.querySelector("button");
  btn.disabled = true;
  btn.textContent = "Testing…";
  try {
    await api("/api/agents/provider", { method: "PUT", body: JSON.stringify({ apiKey: form.apiKey.value, model: form.model.value }) });
    const { result } = await api("/api/agents/provider/test", { method: "POST" });
    if (!result.ok) alert(result.summary);
    await loadOrganisation();
  } catch (err) {
    alert(err.message);
    btn.disabled = false;
    btn.textContent = "Save & test";
  }
});

// --- Run an agent ---

document.addEventListener("submit", async (e) => {
  const form = e.target.closest("form[data-agent-run]");
  if (!form) return;
  e.preventDefault();
  const btn = form.querySelector("button[type=submit]");
  const errEl = form.querySelector("[data-agent-error]");
  errEl.classList.remove("show");
  btn.disabled = true;
  btn.textContent = "Running — this can take a minute…";
  try {
    const inputs = {};
    for (const el of form.querySelectorAll("input[name], textarea[name]")) {
      if (el.name !== "__title" && el.name !== "__documents") inputs[el.name] = el.value;
    }
    const files = form.__documents?.files || [];
    if (files.length) btn.textContent = `Reading ${files.length} document(s) and running — this can take a minute…`;
    const fd = new FormData();
    fd.set("title", form.__title.value);
    fd.set("inputs", JSON.stringify(inputs));
    for (const f of files) fd.append("documents", f);
    const { run } = await api(`/api/agents/${form.dataset.agentRun}/run`, { method: "POST", body: fd });
    const holder = document.querySelector(`[data-agent-output="${form.dataset.agentRun}"]`);
    holder.innerHTML = renderRunView(run);
    holder.scrollIntoView({ behavior: "smooth", block: "start" });
    if (run.status === "running") followRun(run.id, holder);
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.add("show");
  } finally {
    btn.disabled = false;
    btn.textContent = "Run agent";
  }
});

/**
 * Watch a multi-pass run to the end.
 *
 * The passes are minutes apart, so the console shows which one is in
 * flight rather than a spinner: a person can see that the reconciliation
 * pass is reading their eight documents against each other, and that
 * there are five more to come.
 */
const following = new Set();
async function followRun(runId, holder) {
  if (following.has(runId)) return;
  following.add(runId);
  try {
    for (;;) {
      await new Promise((r) => setTimeout(r, 6000));
      let run;
      try {
        ({ run } = await api(`/api/agents/runs/${runId}`));
      } catch {
        continue; // a dropped poll is not a failed run
      }
      const target = holder?.isConnected ? holder : document.getElementById("agent-run-viewer");
      if (target) target.innerHTML = renderRunView(run);
      if (run.status !== "running") break;
    }
  } finally {
    following.delete(runId);
  }
}

/** Where a multi-pass run has got to. */
function renderStages(run) {
  if (!run.stages?.length) return "";
  const mark = { done: "✓", running: "→", pending: "·" };
  const rows = run.stages
    .map((st, i) => {
      const on = st.state === "running";
      return `<tr style="${on ? "font-weight:600;" : st.state === "pending" ? "opacity:0.5;" : ""}">
        <td style="width:26px;color:var(--amber,#9c7a3c);">${mark[st.state] || "·"}</td>
        <td>Pass ${i + 1} — ${esc(st.label)}</td>
        <td style="text-align:right;font-size:0.78rem;" class="muted">${st.state === "done" ? "done" : on ? "working…" : ""}</td>
      </tr>`;
    })
    .join("");
  const done = run.stages.filter((s) => s.state === "done").length;
  // How many passes actually survived — that is what a resume starts
  // from. The pass text itself lives in the run's pack file, so the row
  // carries only the list of keys.
  const held = (run.passesHeld || Object.keys(run.passes || {})).length;
  return `<div style="margin:10px 0 4px;">
    <p class="muted" style="font-size:0.84rem;margin-bottom:6px;">
      ${run.status === "running"
        ? `Pass ${Math.min(done + 1, run.stages.length)} of ${run.stages.length}. Each pass is a separate piece of reasoning over the whole document set, so this takes several minutes — you can leave this page and come back to it.`
        : run.status === "failed"
          // It used to say "Completed in 6 passes" over a run that had died,
          // directly above the message explaining that it had died.
          ? `Stopped after ${done} of ${run.stages.length} passes.${held ? ` ${held} saved — resume it and only the rest are run again.` : ""}`
          : `Completed in ${run.stages.length} passes.`}
    </p>
    ${run.status === "failed" && held
      ? `<p style="margin:6px 0 8px;"><button class="btn-block" data-run-resume="${run.id}" style="width:auto;padding:8px 18px;">Resume from pass ${held + 1}</button></p>`
      : ""}
    <table style="font-size:0.86rem;width:100%;"><tbody>${rows}</tbody></table>
  </div>`;
}

/**
 * The tender pack's issue check, shown where the approval happens.
 *
 * It is not a note. Notes are the exception report — depth reduced, this pass
 * is INCOMPLETE, carried over from an interrupted run — and they render red,
 * so a clean reconciliation among them reads as one more thing that went
 * wrong. This is the one line that says whether the pack may leave.
 */
function packCheck(run) {
  const c = run.packCheck;
  if (!c) return "";
  const good = c.ok;
  const border = good ? "var(--ok,#2e7d4f)" : "var(--danger,#c0392b)";
  const head = good
    ? `Scope and price reconcile — ${c.matched} of ${c.scopeItems} scope items priced, ${c.pricedLines} priced lines, every one specified.`
    : "This pack does not reconcile and must not be issued as it stands.";
  const detail = good
    ? "Checked by the system on this run, not by eye. The result is printed on the issue certificate at Part 8."
    : "The exceptions are listed below. Each one has to be closed before the pack goes out.";
  return `<div style="border-left:4px solid ${border};padding:8px 12px;margin-top:12px;">
    <p style="margin:0;font-size:0.86rem;color:${border};"><b>${esc(head)}</b></p>
    <p class="muted" style="margin:4px 0 0;font-size:0.8rem;">${esc(detail)}</p>
  </div>`;
}

/**
 * What this run cost, per pass.
 *
 * The per-pass split is the useful part rather than the total: it is how
 * somebody sees that the working paper — one pass, which reads everything —
 * is usually the dearest part of a run, and it is what makes a decision about
 * scope or about the route an informed one rather than a guess.
 *
 * A run with no cost record says so. It is not shown as nought, because a run
 * that predates the meter cost something and nobody knows what.
 */
function runCost(run) {
  const a = run.acu;
  if (!a || typeof a.acu !== "number") return "";
  const stages = (a.byStage || []).slice().sort((x, y) => y.acu - x.acu);
  const capped = a.cap !== null && a.cap !== undefined;
  const cached = typeof a.cachedShare === "number" ? Math.round(a.cachedShare * 100) : null;
  return `<details style="margin-top:10px;"><summary class="muted" style="cursor:pointer;font-size:0.84rem;">Cost: ${a.acu} ACU across ${a.calls} call(s)${cached === null ? "" : `, ${cached}% of input served from cache`}${capped ? ` · budget ${a.cap} ACU` : " · uncapped"}</summary>
    <table class="lines" style="margin-top:8px;font-size:0.82rem;"><thead><tr><th>Pass</th><th style="text-align:right;">Calls</th><th style="text-align:right;">ACU</th></tr></thead><tbody>
      ${stages.map((s) => `<tr><td>${esc(s.key)}</td><td style="text-align:right;">${s.calls}</td><td style="text-align:right;">${s.acu}</td></tr>`).join("")}
    </tbody></table>
    ${(a.unpriced || []).length ? `<p class="muted" style="color:var(--danger,#c0392b);font-size:0.82rem;">Part of this run used ${esc((a.unpriced || []).join(", "))}, for which no rate is configured. That part is unpriced rather than free.</p>` : ""}
    <p class="muted" style="font-size:0.8rem;">An ACU is an internal unit anchored on a thousand output tokens on the frontier route. It is deliberately not converted to money: a stale price list produces a confident number that is wrong.${capped ? "" : " Nothing capped this run — metering is not capping."}</p>
  </details>`;
}

function renderRunView(run) {
  const decide =
    run.status === "awaiting_approval"
      ? `<div style="margin-top:10px;">
          <button class="btn-block" data-run-decide="approve" data-run-id="${run.id}" style="width:auto;padding:10px 20px;">Approve</button>
          <button class="btn-run" data-run-decide="reject" data-run-id="${run.id}" style="margin-left:8px;">Reject</button>
          <span class="muted" style="margin-left:10px;font-size:0.8rem;">Approval is recorded against your name — nothing is acted on until a human approves.${run.document ? " <b>Approving this run is what puts it into the document studio</b> — the button to draft it appears here once you have." : ""}</span>
        </div>`
      : `<p class="muted" style="margin-top:10px;">${esc(run.status)}${run.decidedBy ? ` by ${esc(run.decidedBy)}` : ""}${run.decisionNote ? ` — "${esc(run.decisionNote)}"` : ""}</p>`;
  // An approved diagnostic is one click from being an issued report: the
  // twelve sections are split out of the output and land in the document
  // form for review, rather than being retyped from this box.
  const draft =
    run.document && run.status === "approved"
      ? `<div style="margin-top:10px;">
          <button class="btn-block" data-run-draft="${run.id}" style="width:auto;padding:10px 20px;">Draft as ${esc(run.document.label)}</button>
          ${run.agent === "diagnostic" ? `<button class="btn-run" data-run-specimen="${run.id}" style="margin-left:8px;">Draft as specimen extract</button>` : ""}
          <span class="muted" style="margin-left:10px;font-size:0.8rem;">${run.agent === "diagnostic"
            ? "The report is the client's. The specimen is the client-safe extract for the website and for a pitch — the findings, two sections in full, and a contents list of the rest, watermarked and labelled as a worked example."
            : run.agent === "tender-pack"
            ? "The pack is numbered once and issued once, and every part prints on its own from the document register — which is how a tenderer receives it."
            : "The sections are split out of the output and land in the document form for review, rather than being retyped from this box."}</span>
        </div>`
      : "";
  // THE COST GOES IN THE HEADER, NEXT TO THE TOKENS, BECAUSE TOKENS ARE NOT A
  // COST. A hundred thousand tokens on the small route and a hundred thousand
  // on the frontier route are two different invoices, and until the meter was
  // wired in this line showed the number that cannot be acted on and not the
  // one that can.
  const cost = run.acu && typeof run.acu.acu === "number"
    ? ` · <b>${run.acu.acu} ACU</b>`
    : run.status === "awaiting_approval" || run.status === "approved"
      ? ` · <span title="This run finished before the meter was wired in. Its cost is not known, which is not the same as nil.">cost not recorded</span>`
      : "";
  const head = `<h3>${esc(run.title)} <span class="muted" style="font-weight:400;font-size:0.78rem;">· ${esc(run.agentName)}${run.model ? ` · ${esc(run.model)}` : ""}${run.usage ? ` · ${(run.usage.input + run.usage.output).toLocaleString()} tokens` : ""}${cost}</span></h3>`;
  const wrap = (inner) =>
    `<div class="section-block" style="border:1.5px solid var(--amber,#9c7a3c);border-radius:10px;padding:16px 18px;margin-top:12px;">${head}${inner}</div>`;

  if (run.status === "running") return wrap(renderStages(run));
  if (run.status === "failed") {
    return wrap(
      `${renderStages(run)}<p class="error-note" style="margin-top:8px;">${esc(run.error || "This run failed.")}</p>`
    );
  }

  return wrap(`
    ${renderStages(run)}
    ${run.truncated ? '<p class="muted" style="color:var(--danger,#c0392b);">Output hit the length limit — the end may be cut off; re-run with a narrower scope if needed.</p>' : ""}
    ${packCheck(run)}
    ${runCost(run)}
    ${(run.notes || []).map((n) => `<p class="muted" style="color:var(--danger,#c0392b);font-size:0.84rem;">${esc(n)}</p>`).join("")}
    <pre style="white-space:pre-wrap;font-family:inherit;font-size:0.88rem;line-height:1.6;background:var(--paper,#f7f5f0);border:1px solid var(--line);border-radius:7px;padding:14px 16px;max-height:520px;overflow:auto;">${esc(run.output || "")}</pre>
    ${decide}
    ${draft}`);
}

document.addEventListener("click", async (e) => {
  const open = e.target.closest("button[data-run-open]");
  const decide = e.target.closest("button[data-run-decide]");
  const del = e.target.closest("button[data-run-del]");
  const draft = e.target.closest("button[data-run-draft]");
  const spec = e.target.closest("button[data-run-specimen]");
  if (spec) {
    spec.disabled = true;
    try {
      const d = await api(`/api/docs/from-run/${spec.dataset.runSpecimen}?template=specimen`);
      // Said before the form appears, not after. A specimen is published,
      // and the one way it does real damage is by naming a real engagement.
      alert(
        `${d.specimenWarning}\n\n`
        + (d.missing.length ? `Not found in this run, and left blank:\n· ${d.missing.join("\n· ")}\n\n` : "")
        + "Give it an illustrative project name, read the three sections through, then generate."
      );
      await openDocPrefill(d.template, d.data, undefined, d.runId);
    } catch (err) {
      alert(err.message);
    } finally {
      spec.disabled = false;
    }
    return;
  }
  const resume = e.target.closest("button[data-run-resume]");
  if (resume) {
    resume.disabled = true; resume.textContent = "Resuming…";
    try {
      const out = await api(`/api/agents/runs/${resume.dataset.runResume}/resume`, { method: "POST" });
      const viewer = document.getElementById("agent-run-viewer");
      viewer.innerHTML = renderRunView(out.run);
      followRun(out.run.id, viewer);
    } catch (err) {
      alert(err.message);
      resume.disabled = false; resume.textContent = "Resume";
    }
    return;
  }
  if (draft) {
    draft.disabled = true;
    try {
      const d = await api(`/api/docs/from-run/${draft.dataset.runDraft}`);
      // Say what did not come across before the form scrolls away — a
      // blank section in a diagnostic is a failed engagement, not a tidy
      // omission.
      if (d.missing.length) {
        alert(
          `${d.matched} of ${d.matched + d.missing.length} sections were found in this run.\n\nNot found, and left blank for you to complete:\n· ${d.missing.join("\n· ")}\n\nThe agent may have been cut off, or used different headings.`
        );
      }
      await openDocPrefill(d.template, d.data);
    } catch (err) {
      alert(err.message);
    } finally {
      draft.disabled = false;
    }
    return;
  }
  if (open) {
    try {
      const { run } = await api(`/api/agents/runs/${open.dataset.runOpen}`);
      const viewer = document.getElementById("agent-run-viewer");
      viewer.innerHTML = renderRunView(run);
      viewer.scrollIntoView({ behavior: "smooth", block: "start" });
      // Opening a run that is still working picks the watch back up —
      // the passes outlive a page reload.
      if (run.status === "running") followRun(run.id, viewer);
    } catch (err) {
      alert(err.message);
    }
    return;
  }
  if (decide) {
    const approve = decide.dataset.runDecide === "approve";
    const note = approve ? "" : prompt("Why is this run rejected? (recorded on the run)") || "";
    if (!approve && note === null) return;
    decide.disabled = true;
    try {
      await api(`/api/agents/runs/${decide.dataset.runId}/decision`, {
        method: "POST",
        body: JSON.stringify({ decision: approve ? "approve" : "reject", note }),
      });
      const id = decide.dataset.runId;
      await loadOrganisation();
      // Reloading the panel empties the viewer. Put the decided run back
      // in it, so an approval leads straight to what it unlocks rather
      // than to a blank space and a second search for the row.
      const { run } = await api(`/api/agents/runs/${id}`).catch(() => ({ run: null }));
      const viewer = document.getElementById("agent-run-viewer");
      if (run && viewer) {
        viewer.innerHTML = renderRunView(run);
        viewer.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    } catch (err) {
      alert(err.message);
      decide.disabled = false;
    }
    return;
  }
  if (del) {
    if (!confirm("Delete this agent run from the log?")) return;
    await api(`/api/agents/runs/${del.dataset.runDel}`, { method: "DELETE" }).catch((err) => alert(err.message));
    await loadOrganisation();
  }
});


// -------------------------------------------------------------- DPS pipeline


async function cosDps() {
  const { pipeline, stages, evidence, requirements, kpis } = await api("/api/commercial/dps");
  const today = new Date().toISOString().slice(0, 10);

  const kpiRow = `<div class="kpis">
    <div class="kpi accent"><b>${kpis.live}</b><span>Live in pipeline</span></div>
    <div class="kpi green"><b>${kpis.submittable}</b><span>Ready to submit today</span></div>
    <div class="kpi"><b>${kpis.preparing}</b><span>Preparing</span></div>
    <div class="kpi"><b>${kpis.submitted}</b><span>Submitted</span></div>
    <div class="kpi"><b>${kpis.accepted}</b><span>Accepted</span></div>
  </div>`;

  const stageSel = (d) =>
    `<select data-dps-stage="${d.id}">${stages
      .map((s) => `<option value="${s}" ${s === d.stage ? "selected" : ""}>${s}</option>`)
      .join("")}</select>`;

  const gap = (d) => {
    if (!d.readiness.totalCount) return '<span class="muted">—</span>';
    if (d.readiness.ready) return pill(`Ready — all ${d.readiness.totalCount} met`, "ok");
    return (
      `<div style="margin-bottom:5px;">${pill(`${d.readiness.readyCount} of ${d.readiness.totalCount} met`, "warning")}</div>` +
      d.readiness.missing.map((m) => `<span class="pill alert" style="margin:0 3px 3px 0;">${esc(m.label)}</span>`).join("")
    );
  };

  const closing = (d) => {
    if (!d.closingDate) return '<span class="muted">—</span>';
    const days = Math.round((new Date(d.closingDate) - new Date(today)) / 864e5);
    const cls = days < 0 ? "alert" : days < 90 ? "warning" : "";
    return `${esc(d.closingDate)}<div class="muted">${pill(days < 0 ? "closed" : `${days} days`, cls)}</div>`;
  };

  const rows = pipeline
    .map(
      (d) => `<tr${["excluded", "lapsed", "rejected"].includes(d.stage) ? ' style="opacity:0.6;"' : ""}>
      <td><b>${esc(d.name)}</b><div class="muted">${esc(d.buyer || "")}</div>
        ${d.fit ? `<div class="muted" style="margin-top:5px;font-size:0.8rem;">${esc(d.fit)}</div>` : ""}</td>
      <td>${esc(d.lot || "—")}<div class="muted" style="margin-top:4px;">${esc(d.value || "")}${d.location ? ` · ${esc(d.location)}` : ""}</div></td>
      <td>${d.portalUrl ? `<a href="${esc(safeUrl(d.portalUrl))}" target="_blank" rel="noopener">${esc(d.portal || "Portal")}</a>` : esc(d.portal || "—")}
        ${d.reference ? `<div class="muted" style="margin-top:4px;font-size:0.76rem;">Ref ${esc(d.reference)}</div>` : ""}</td>
      <td>${closing(d)}</td>
      <td>${gap(d)}</td>
      <td>${stageSel(d)}<div class="muted" style="margin-top:4px;">${esc(d.owner || "")}</div></td>
      <td><input data-dps-notes="${d.id}" value="${esc(d.notes || "")}" placeholder="Notes" style="width:180px;">
        ${isAdmin ? `<br><button class="btn-run" data-dps-del="${d.id}" style="margin-top:5px;">Delete</button>` : ""}</td>
    </tr>`
    )
    .join("");

  const table = pipeline.length
    ? wrapT(`<table><thead><tr><th style="min-width:230px;">Route to market</th><th>Lot / value</th><th>Portal</th><th>Closing</th><th style="min-width:200px;">Still missing</th><th>Stage / owner</th><th>Notes</th></tr></thead><tbody>${rows}</tbody></table>`)
    : '<p class="empty-note">No routes recorded yet.</p>';

  const evidenceGrid = evidence
    .map(
      (e) => `<label style="display:flex;gap:8px;align-items:flex-start;padding:7px 0;">
        <input type="checkbox" data-dps-ev="${e.id}" ${e.held ? "checked" : ""}>
        <span>${esc(e.label)}${e.by ? `<div class="muted" style="font-size:0.76rem;">${esc(e.by)} · ${new Date(e.at).toLocaleDateString("en-GB")}</div>` : ""}</span>
      </label>`
    )
    .join("");

  const reqOptions = Object.entries(requirements)
    .map(([k, r]) => `<label style="display:inline-flex;gap:5px;align-items:center;margin:0 12px 6px 0;font-size:0.82rem;">
      <input type="checkbox" name="requires" value="${k}"> ${esc(r.label)}</label>`)
    .join("");

  return (
    kpiRow +
    `<p class="panel-sub" style="margin:-6px 0 18px;">A DPS admits new suppliers for its whole life — so the constraint is the selection stage, not the closing date. <b>Still missing</b> is computed live: insurance, SSIP and Constructionline resolve from <b>Gates &amp; set-up</b>, so ticking one there clears it on every route that needs it. Requirement lists are our reading of each notice — confirm against the real selection questionnaire and correct the row.</p>` +
    block("Pipeline", table) +
    block(
      "Evidence register — what the set-up checklist does not carry",
      `<p class="muted" style="margin-bottom:10px;">Tick only what genuinely exists and can be produced on request. These feed the <b>Still missing</b> column directly.</p>
       <div style="columns:2;column-gap:34px;">${evidenceGrid}</div>`
    ) +
    block(
      "Add a route to market",
      `<form id="dps-form">
        <div class="team-form" style="flex-wrap:wrap;margin-bottom:10px;">
          <input name="name" required placeholder="DPS / framework name" style="flex:2;min-width:240px;">
          <input name="buyer" placeholder="Buying authority" style="flex:1.2;">
          <input name="portal" placeholder="Portal — e.g. in-Tend, Jaggaer">
          <input name="portalUrl" type="url" placeholder="Portal URL">
        </div>
        <div class="team-form" style="flex-wrap:wrap;margin-bottom:10px;">
          <input name="lot" placeholder="Lot / category" style="flex:2;min-width:220px;">
          <input name="value" placeholder="Value">
          <input name="location" placeholder="Location">
          <input name="closingDate" type="date" title="Closing date">
          <input name="priority" type="number" min="1" max="99" placeholder="Priority" style="width:100px;">
        </div>
        <textarea name="fit" placeholder="Why it fits — or why it does not" style="width:100%;min-height:60px;padding:10px 12px;border:1.5px solid var(--line);border-radius:7px;font-family:inherit;font-size:0.9rem;margin-bottom:10px;"></textarea>
        <div style="margin-bottom:10px;"><span class="muted" style="font-size:0.8rem;display:block;margin-bottom:6px;">What its selection stage demands:</span>${reqOptions}</div>
        <button class="btn-block" type="submit" style="width:auto;padding:12px 22px;">Add to pipeline</button>
      </form>`
    )
  );
}

document.addEventListener("submit", async (e) => {
  const form = e.target.closest("#dps-form");
  if (!form) return;
  e.preventDefault();
  const body = Object.fromEntries([...form.querySelectorAll("input[name]:not([type=checkbox]), textarea[name]")].map((i) => [i.name, i.value]));
  body.requires = [...form.querySelectorAll('input[name="requires"]:checked')].map((i) => i.value);
  try {
    await api("/api/commercial/dps", { method: "POST", body: JSON.stringify(body) });
    renderCosSection();
  } catch (err) {
    alert(err.message);
  }
});

document.addEventListener("change", async (e) => {
  const stage = e.target.closest("select[data-dps-stage]");
  const ev = e.target.closest("input[data-dps-ev]");
  try {
    if (stage) {
      await api(`/api/commercial/dps/${stage.dataset.dpsStage}`, { method: "PATCH", body: JSON.stringify({ stage: stage.value }) });
      renderCosSection();
    } else if (ev) {
      await api(`/api/commercial/dps-evidence/${ev.dataset.dpsEv}`, { method: "PATCH", body: JSON.stringify({ held: ev.checked }) });
      renderCosSection();
    }
  } catch (err) {
    alert(err.message);
  }
});

document.addEventListener("blur", async (e) => {
  const notes = e.target.closest?.("input[data-dps-notes]");
  if (!notes) return;
  try {
    await api(`/api/commercial/dps/${notes.dataset.dpsNotes}`, { method: "PATCH", body: JSON.stringify({ notes: notes.value }) });
  } catch (err) {
    alert(err.message);
  }
}, true);

document.addEventListener("click", async (e) => {
  const del = e.target.closest("button[data-dps-del]");
  if (!del) return;
  if (!confirm("Remove this route from the pipeline?")) return;
  try {
    await api(`/api/commercial/dps/${del.dataset.dpsDel}`, { method: "DELETE" });
    renderCosSection();
  } catch (err) {
    alert(err.message);
  }
});
