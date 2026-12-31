/**
 * ETABLIX document branding — the house style, as a renderer.
 *
 * One content list, two outputs. Every block is recorded as data as it is
 * built and rendered twice: through the `docx` library for Word, and as HTML
 * that Playwright prints to PDF.
 *
 * That is not a flourish. Rendering both from one list is the only way to
 * guarantee the two files say the same thing, which matters more for a policy
 * than for anything else: a Word copy and a PDF copy of the same policy that
 * differ is a governance defect.
 *
 * It was also, for a while, the only way at all: this environment's
 * LibreOffice shipped without its Writer module — `libswlo.so` absent — so
 * `soffice` could not load a .docx and no PDF could be converted from the Word
 * file. That is no longer true, and the note is corrected rather than deleted
 * because it is the reason the renderer is built this way. `soffice --headless
 * --convert-to pdf` now works on this image, which is how the playbook's
 * preview PDF is rebuilt; it is still not how a policy's PDF is made, for the
 * reason in the paragraph above.
 *
 * The print runs through Playwright rather than the Chromium command line
 * because only the protocol print exposes a footer template, and a policy of
 * any length with no page numbers cannot be referenced in a meeting.
 *
 *   const B = require("./brand.cjs");
 *   const d = B.doc({ slug: "edi", kicker: "...", title: "...", sub: "...",
 *                     control: [["Document", "..."]] });
 *   d.h1("1. Heading");  d.p("Words.");  d.bullet("A point.");
 *   d.build();
 *
 * `docx` is not a project dependency and is not in package.json. It is
 * resolved from the globally installed modules, the same way playwright is
 * below; set ETABLIX_DOCX to point somewhere else.
 */
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

/**
 * RESOLVED, NOT HARDCODED.
 *
 * This was an absolute path into one session's scratchpad directory, written
 * into the repository. It worked for exactly as long as that session's
 * scratchpad existed: a fresh container has no such directory, so every
 * document builder — and the two test suites that drive them — failed on a
 * missing module at a path that had a session id in it. Resolved from the
 * global modules, the same mechanism playwright already used on the next
 * line, it works in any session on any machine; ETABLIX_DOCX still overrides
 * it for a local checkout that has its own copy.
 */
const GLOBAL_MODULES = (() => {
  try { return execSync("npm root -g").toString().trim(); } catch { return ""; }
})();
const DOCX = process.env.ETABLIX_DOCX
  || (GLOBAL_MODULES ? path.join(GLOBAL_MODULES, "docx") : "docx");
const PLAYWRIGHT = process.env.ETABLIX_PLAYWRIGHT
  || (GLOBAL_MODULES ? path.join(GLOBAL_MODULES, "playwright") : "playwright");

const D = require(DOCX);
const { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell,
        WidthType, ShadingType, BorderStyle, PageBreak, Header, Footer,
        PageNumber, AlignmentType, LevelFormat, HeadingLevel,
        ImageRun, HorizontalPositionAlign, VerticalPositionAlign,
        HorizontalPositionRelativeFrom, VerticalPositionRelativeFrom,
        TextWrappingType } = D;

const INK = "14181D", GOLD = "9C7A3C", SLATE = "5B6672", PAPER = "F2EFE7", TINT = "EFE6D2";
const F = "Arial";
const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const COMPANY = "A trading name of JNN GLOBAL LTD · Company number 15405437";
const FOOTER_ID = "JNN GLOBAL LTD · 15405437";

function doc(meta) {
  const { slug, kicker, title, sub, rev = "1", running, control = [],
          outDir = __dirname, kind = "policy", draftNote = true,
          watermark = null, letter = false, letterhead = [] } = meta;
  const outBase = path.join(outDir, "ETABLIX-" + slug);
  const blocks = [];
  const body = [];
  const push = (kind, data, node) => { blocks.push({ kind, ...data }); body.push(node); return node; };

  /* ---------- paragraph primitives ---------- */
  const p = (text, o = {}) => push("p", { text, o }, new Paragraph({
    spacing: { before: o.before ?? 90, after: o.after ?? 90, line: 280 },
    border: o.rule ? { bottom: { style: BorderStyle.SINGLE, size: 6, color: GOLD, space: 6 } } : undefined,
    children: [new TextRun({ text, font: F, size: o.size ?? 20, bold: o.bold,
                             italics: o.italics, color: o.color ?? INK })],
  }));

  const rich = (runs, o = {}) => push("rich", { runs }, new Paragraph({
    spacing: { before: o.before ?? 90, after: o.after ?? 90, line: 280 },
    children: runs.map((r) => new TextRun({ text: r.t, font: F, size: 20,
      bold: r.b, italics: r.i, color: r.c ?? INK })),
  }));

  const h1 = (text) => push("h1", { text }, new Paragraph({
    heading: HeadingLevel.HEADING_1,
    spacing: { before: 380, after: 150 }, keepNext: true,
    border: { bottom: { style: BorderStyle.SINGLE, size: 8, color: GOLD, space: 6 } },
    children: [new TextRun({ text, font: F, size: 26, bold: true, color: INK })],
  }));

  const h2 = (text) => push("h2", { text }, new Paragraph({
    heading: HeadingLevel.HEADING_2,
    spacing: { before: 260, after: 110 }, keepNext: true,
    children: [new TextRun({ text, font: F, size: 21, bold: true, color: GOLD })],
  }));

  const bullet = (text) => push("bullet", { text }, new Paragraph({
    numbering: { reference: "etx-bullets", level: 0 },
    spacing: { before: 50, after: 50, line: 280 },
    children: [new TextRun({ text, font: F, size: 20, color: INK })],
  }));

  const richBullet = (runs) => push("richBullet", { runs }, new Paragraph({
    numbering: { reference: "etx-bullets", level: 0 },
    spacing: { before: 50, after: 50, line: 280 },
    children: runs.map((r) => new TextRun({ text: r.t, font: F, size: 20,
      bold: r.b, italics: r.i, color: r.c ?? INK })),
  }));

  const note = (text) => push("note", { text }, new Paragraph({
    spacing: { before: 150, after: 150, line: 280 },
    shading: { type: ShadingType.CLEAR, fill: TINT, color: "auto" },
    border: { left: { style: BorderStyle.SINGLE, size: 18, color: GOLD, space: 10 } },
    indent: { left: 170, right: 170 },
    children: [new TextRun({ text, font: F, size: 19, color: INK })],
  }));

  const fillIn = (text) => push("fill", { text }, new Paragraph({
    spacing: { before: 90, after: 90, line: 280 }, indent: { left: 170 },
    children: [new TextRun({ text, font: F, size: 19, italics: true, color: SLATE })],
  }));

  /**
   * A SIGNATURE THE SIGNATORY SUPPLIED, TYPESET — NOT ONE THIS CODE INVENTS.
   *
   * The only legitimate use of this is an image file the person whose
   * signature it is has handed over for the purpose. It renders in both
   * outputs, because a Word copy with a signature and a PDF copy without one
   * are two different documents claiming to be the same.
   *
   * Width is in millimetres so the signature stays the size a person signs
   * at, rather than whatever the source PNG happens to be.
   */
  const signature = (file, o = {}) => {
    const mmW = o.mm || 45;
    const png = fs.readFileSync(file);
    const dim = (() => {           // PNG IHDR: width and height, big-endian, at byte 16
      try { return { w: png.readUInt32BE(16), h: png.readUInt32BE(20) }; }
      catch { return { w: 255, h: 43 }; }
    })();
    const ratio = dim.h / dim.w;
    const ptW = Math.round(mmW * 2.834645);          // mm → points
    const ptH = Math.round(ptW * ratio);
    push("signature", { data: png.toString("base64"), mm: mmW, ratio },
      new Paragraph({
        spacing: { before: 60, after: 60 },
        children: [new ImageRun({ data: png, transformation: { width: ptW, height: ptH } })],
      }));
  };

  const pageBreak = () => push("break", {}, new Paragraph({ children: [new PageBreak()] }));

  /* ---------- tables ---------- */
  const cell = (text, o = {}) => new TableCell({
    width: { size: o.w, type: WidthType.DXA },
    shading: o.fill ? { type: ShadingType.CLEAR, fill: o.fill, color: "auto" } : undefined,
    margins: { top: 70, bottom: 70, left: 110, right: 110 },
    children: [new Paragraph({
      spacing: { before: 0, after: 0, line: 250 },
      children: [new TextRun({ text, font: F, size: o.size ?? 18, bold: o.bold, color: o.color ?? INK })],
    })],
  });

  const table = (widths, head, rows, o = {}) => push("table", { head, rows, size: o.size }, new Table({
    width: { size: widths.reduce((a, b) => a + b, 0), type: WidthType.DXA },
    columnWidths: widths,
    rows: [
      new TableRow({ tableHeader: true,
        children: head.map((t, i) => cell(t, { w: widths[i], bold: true, fill: INK, color: "FFFFFF", size: o.size ? o.size - 1 : 17 })) }),
      ...rows.map((r, ri) => new TableRow({
        children: r.map((t, i) => cell(t, { w: widths[i], fill: ri % 2 ? PAPER : undefined, size: o.size })) })),
    ],
  }));

  /* ---------- letterhead or cover ----------

     LETTER MODE exists because supplier onboarding keeps asking for the same
     thing: a statement "on official company letterhead" carrying the legal name,
     the registered address, the tax references and a signature. A document that
     opens with a full cover page and a control table is not a letter, and a
     buyer's compliance team reads it as the wrong artefact.

     So `letter: true` renders the same letterhead band, then an address block,
     then the body — one continuous page, no cover, no page break. Everything
     else about the house style is unchanged, which is the point: it is the same
     letterhead, not a second brand. */
  push("brand", {}, new Paragraph({ spacing: { before: letter ? 220 : 760, after: 0 },
    children: [new TextRun({ text: "ETABLIX", font: F, size: letter ? 40 : 56, bold: true, color: INK })] }));
  push("strap", {}, new Paragraph({ spacing: { before: 0, after: 60 },
    children: [new TextRun({ text: "INTEGRATED SITE SERVICES", font: F, size: 18, bold: true, color: GOLD })] }));
  p(COMPANY, { size: 18, color: SLATE, rule: true, after: letter ? 160 : 380 });

  if (letter) {
    for (const line of letterhead) p(line, { size: 17, color: SLATE, before: 0, after: 20 });
    p("", { after: 200 });
    if (title) push("title", { text: title }, new Paragraph({ spacing: { before: 120, after: 160 },
      children: [new TextRun({ text: title, font: F, size: 28, bold: true, color: INK })] }));
  } else {
    push("kicker", { text: kicker }, new Paragraph({ spacing: { before: 260, after: 0 },
      children: [new TextRun({ text: kicker, font: F, size: 30, bold: true, color: GOLD })] }));
    push("title", { text: title }, new Paragraph({ spacing: { before: 0, after: 0 },
      children: [new TextRun({ text: title, font: F, size: 44, bold: true, color: INK })] }));
    if (sub) push("sub", { text: sub }, new Paragraph({ spacing: { before: 60, after: 420 },
      children: [new TextRun({ text: sub, font: F, size: 26, color: SLATE })] }));
    if (control.length) table([2300, 6000], ["", ""], control);
    p("", { after: 300 });
    if (draftNote) {
      note("This document is issued in draft until every bracketed field is completed and it is "
         + `signed and dated. An unsigned, undated ${kind} is treated at a selection stage as a `
         + "draft, and a draft evidences nothing.");
    }
    pageBreak();
  }

  /* ---------- signature ---------- */
  /* The signatory is named rather than bracketed. The company has one director,
     he approves every one of these, and "[name]" on a document uploaded to a
     buyer's portal reads as unfinished. A caller may pass another name; nobody
     currently needs to. */
  const approval = (signatory = "Justin Ngolu Nseya MCIOB", role = "Managing Director") => {
    h1("Approval");
    p("This policy is a live document. It is reviewed on the dates recorded on the cover and "
    + "reissued whenever the work, the people or the law changes.", { after: 380 });
    p("Signed  ..............................................................", { after: 140 });
    p("Name  " + signatory, { after: 60 });
    p("Position  " + role, { after: 60 });
    p("Date  ....................................", { after: 300 });
  };

  /* ---------- html ---------- */
  const runsHtml = (runs) => runs.map((r) =>
    `<span${r.b ? ' class="b"' : r.i ? ' class="i"' : ""}>${esc(r.t)}</span>`).join("");

  function html() {
    const out = [];
    let inList = false;
    const closeList = () => { if (inList) { out.push("</ul>"); inList = false; } };
    const openList = () => { if (!inList) { out.push("<ul>"); inList = true; } };

    for (const b of blocks) {
      if (b.kind !== "bullet" && b.kind !== "richBullet") closeList();
      switch (b.kind) {
        case "brand":  out.push('<p class="brand">ETABLIX</p>'); break;
        case "strap":  out.push('<p class="strap">INTEGRATED SITE SERVICES</p>'); break;
        case "kicker": out.push(`<p class="kicker">${esc(b.text)}</p>`); break;
        case "title":  out.push(`<h1 class="doctitle">${esc(b.text)}</h1>`); break;
        case "sub":    out.push(`<p class="docsub">${esc(b.text)}</p>`); break;
        case "break":  out.push('<div class="pb"></div>'); break;
        case "signature":
          out.push(`<p class="sig"><img alt="" style="width:${b.mm}mm;height:auto" src="data:image/png;base64,${b.data}"></p>`); break;
        case "h1":     out.push(`<h2>${esc(b.text)}</h2>`); break;
        case "h2":     out.push(`<h3>${esc(b.text)}</h3>`); break;
        case "note":   out.push(`<div class="note">${esc(b.text)}</div>`); break;
        case "fill":   out.push(`<p class="fillin">${esc(b.text)}</p>`); break;
        case "bullet": openList(); out.push(`<li>${esc(b.text)}</li>`); break;
        case "richBullet": openList(); out.push(`<li>${runsHtml(b.runs)}</li>`); break;
        case "rich":   out.push(`<p>${runsHtml(b.runs)}</p>`); break;
        case "p": {
          if (!b.text) { out.push('<p class="spacer"></p>'); break; }
          const cls = [];
          if (b.o && b.o.rule) cls.push("rule");
          if (b.o && b.o.color === SLATE) cls.push("muted");
          out.push(`<p${cls.length ? ` class="${cls.join(" ")}"` : ""}>${esc(b.text)}</p>`);
          break;
        }
        case "table": {
          const blank = b.head.every((h) => h === "");
          const rows = b.rows.map((r) =>
            `<tr>${r.map((c, i) => `<td${blank && i === 0 ? ' class="k"' : ""}>${esc(c)}</td>`).join("")}</tr>`).join("");
          const head = blank ? ""
            : `<thead><tr>${b.head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead>`;
          const sz = b.size ? ` style="font-size:${(b.size / 2).toFixed(1)}pt"` : "";
          out.push(`<table${blank ? ' class="plain"' : ""}${sz}>${head}<tbody>${rows}</tbody></table>`);
          break;
        }
        default: break;
      }
    }
    closeList();

    return `<!doctype html><html lang="en-GB"><head><meta charset="utf-8">
<title>ETABLIX — ${esc(title)}</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 10pt; line-height: 1.5;
         color: #${INK}; margin: 0; }
  p { margin: 0 0 7pt; }
  .spacer { margin: 0 0 10pt; }
  .b { font-weight: 700; } .i { font-style: italic; }
  .muted { color: #${SLATE}; }
  .brand { font-size: 30pt; font-weight: 700; letter-spacing: -0.5pt; margin: 26mm 0 0; }
  .strap { font-size: 9pt; font-weight: 700; letter-spacing: 2pt; color: #${GOLD}; margin: 0 0 3pt; }
  .rule { border-bottom: 1.2pt solid #${GOLD}; padding-bottom: 6pt; margin-bottom: 16pt; }
  .kicker { font-size: 15pt; font-weight: 700; color: #${GOLD}; margin: 12pt 0 0; letter-spacing: 0.5pt; }
  .doctitle { font-size: 25pt; font-weight: 700; margin: 0; line-height: 1.1; letter-spacing: -0.5pt; }
  .docsub { font-size: 13pt; color: #${SLATE}; margin: 3pt 0 18pt; }
  h2 { font-size: 13.5pt; margin: 20pt 0 7pt; padding-bottom: 4pt;
       border-bottom: 1.4pt solid #${GOLD}; page-break-after: avoid; }
  h3 { font-size: 11pt; color: #${GOLD}; margin: 14pt 0 5pt; page-break-after: avoid; }
  ul { margin: 4pt 0 8pt; padding-left: 16pt; }
  li { margin: 0 0 3.5pt; padding-left: 3pt; }
  li::marker { color: #${GOLD}; font-weight: 700; content: "– "; }
  .note { background: #${TINT}; border-left: 3pt solid #${GOLD}; padding: 8pt 11pt;
          margin: 9pt 0; font-size: 9.5pt; page-break-inside: avoid; }
  .fillin { font-style: italic; color: #${SLATE}; font-size: 9.5pt; padding-left: 9pt; }
  table { width: 100%; border-collapse: collapse; margin: 7pt 0 11pt;
          font-size: 8.8pt; page-break-inside: avoid; }
  th { background: #${INK}; color: #fff; text-align: left; padding: 5pt 7pt;
       font-size: 8.4pt; font-weight: 700; }
  table[style] th, table[style] td { font-size: inherit; padding: 4pt 5pt; }
  td { padding: 5pt 7pt; vertical-align: top; border-bottom: 0.5pt solid #d8d3c6; }
  tbody tr:nth-child(even) td { background: #${PAPER}; }
  table.plain th { display: none; }
  td.k { font-weight: 700; width: 28%; }
  .pb { page-break-after: always; }

  /* The watermark. position:fixed is what makes it repeat on every printed
     page in Chromium, and the content sits in its own stacking context above
     it so the words stay readable through it. */
  .wm { position: fixed; top: 0; left: 0; right: 0; bottom: 0; z-index: 0;
        display: flex; align-items: center; justify-content: center; }
  .wm span { transform: rotate(-34deg); font-size: 66pt; font-weight: 700;
             letter-spacing: 5pt; color: rgba(156, 122, 60, 0.26);
             white-space: nowrap; text-transform: uppercase; }
  .content { position: relative; z-index: 1; }
</style></head><body>
${watermark ? `<div class="wm"><span>${esc(watermark)}</span></div>` : ""}
<div class="content">
${out.join("\n")}
</div>
</body></html>`;
  }

  /* ---------- build ---------- */
  async function build() {
    const head = (watermark ? watermark.toUpperCase() + " · " : "")
      + (running || title) + (rev ? " · Rev " + rev : "");

    const { chromium } = require(PLAYWRIGHT);
    const browser = await chromium.launch({ args: ["--no-sandbox"] });

    /* Word has no CSS, so the watermark has to be an image — and there is a
       headless browser open anyway. Rendered once, dropped into the section
       header (which repeats on every page) as a floating image behind the
       text. The PDF gets the same mark from CSS, so the two files carry the
       same watermark rather than one carrying it and the other not. */
    let mark = null;
    if (watermark) {
      const shot = await browser.newPage({ viewport: { width: 1200, height: 1700 } });
      await shot.setContent(`<body style="margin:0;background:transparent">
        <div id="m" style="width:1200px;height:1700px;display:flex;align-items:center;
             justify-content:center;font-family:Arial,Helvetica,sans-serif">
          <span style="transform:rotate(-34deg);font-size:132px;font-weight:700;
                letter-spacing:10px;color:rgba(156,122,60,0.26);white-space:nowrap;
                text-transform:uppercase">${esc(watermark)}</span>
        </div></body>`);
      mark = await shot.locator("#m").screenshot({ omitBackground: true });
      await shot.close();
    }

    const headerChildren = [];
    if (mark) {
      headerChildren.push(new Paragraph({ children: [new ImageRun({
        // `type` is not optional. Without it the part is written as
        // word/media/<hash>.undefined with no matching Default in
        // [Content_Types].xml, and Word opens the file as corrupt.
        type: "png",
        data: mark,
        transformation: { width: 600, height: 850 },
        floating: {
          horizontalPosition: { relative: HorizontalPositionRelativeFrom.PAGE,
                                align: HorizontalPositionAlign.CENTER },
          verticalPosition: { relative: VerticalPositionRelativeFrom.PAGE,
                              align: VerticalPositionAlign.CENTER },
          behindDocument: true,
          wrap: { type: TextWrappingType.NONE },
        },
      })] }));
    }
    headerChildren.push(new Paragraph({
      alignment: AlignmentType.RIGHT,
      border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: TINT, space: 4 } },
      children: [new TextRun({ text: "ETABLIX · " + head, font: F, size: 14, color: SLATE })] }));

    const document = new Document({
      creator: "ETABLIX — Integrated Site Services",
      title, description: "ETABLIX " + title,
      numbering: { config: [{ reference: "etx-bullets", levels: [{
        level: 0, format: LevelFormat.BULLET, text: "–", alignment: AlignmentType.LEFT,
        style: { paragraph: { indent: { left: 360, hanging: 200 } },
                 run: { color: GOLD, font: F, bold: true } } }] }] },
      styles: { default: { document: { run: { font: F, size: 20, color: INK } } } },
      sections: [{
        properties: { page: { margin: { top: 1100, right: 1100, bottom: 1100, left: 1100 } } },
        headers: { default: new Header({ children: headerChildren }) },
        footers: { default: new Footer({ children: [new Paragraph({
          alignment: AlignmentType.RIGHT,
          children: [
            new TextRun({ text: FOOTER_ID + "          ", font: F, size: 14, color: SLATE }),
            new TextRun({ children: [PageNumber.CURRENT], font: F, size: 14, color: SLATE }),
            new TextRun({ text: " of ", font: F, size: 14, color: SLATE }),
            new TextRun({ children: [PageNumber.TOTAL_PAGES], font: F, size: 14, color: SLATE }),
          ] })] }) },
        children: body,
      }],
    });

    fs.writeFileSync(outBase + ".docx", await Packer.toBuffer(document));
    console.log("wrote " + outBase + ".docx");

    const htmlPath = path.join(outDir, "." + slug + ".html");
    fs.writeFileSync(htmlPath, html());
    const rule = `color:#${SLATE};font-family:Arial,Helvetica,sans-serif;font-size:7pt;width:100%;padding:0 19mm;`;
    const page = await browser.newPage();
    await page.goto("file://" + htmlPath, { waitUntil: "load" });
    await page.pdf({
      path: outBase + ".pdf", format: "A4", printBackground: true,
      margin: { top: "22mm", right: "19mm", bottom: "17mm", left: "19mm" },
      displayHeaderFooter: true,
      headerTemplate: `<div style="${rule}text-align:right;">ETABLIX · ${esc(head)}</div>`,
      footerTemplate: `<div style="${rule}display:flex;justify-content:space-between;">`
        + `<span>${FOOTER_ID}</span>`
        + `<span><span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`,
    });
    await browser.close();
    if (!process.env.ETABLIX_KEEP_HTML) fs.unlinkSync(htmlPath);
    console.log("wrote " + outBase + ".pdf");
  }

  return { p, rich, h1, h2, bullet, richBullet, note, fillIn, table, pageBreak, signature,
           approval, build, blocks };
}

module.exports = { doc, INK, GOLD, SLATE, PAPER, TINT, F };
