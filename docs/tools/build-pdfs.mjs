// Renders docs/submission/*.md to professionally formatted PDFs (cover, TOC, Mermaid diagrams, screenshots).
// Usage: cd docs/tools && npm install && CHROME_PATH=/path/to/chrome node build-pdfs.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { marked } from "marked";
import { chromium } from "playwright-core";

const here = path.dirname(fileURLToPath(import.meta.url));
const SUB = path.resolve(here, "../submission");
const MERMAID = pathToFileURL(path.join(here, "node_modules/mermaid/dist/mermaid.min.js")).href;
const DOCS = ["PROJECT_OVERVIEW_AND_DEMONSTRATION_GUIDE", "SOFTWARE_ARCHITECTURE_AND_TECHNICAL_IMPLEMENTATION"];

const CSS = `
@page { size: A4; margin: 18mm 16mm 20mm 16mm; }
* { box-sizing: border-box; }
body { font-family: "Inter", "DejaVu Sans", "Segoe UI", Arial, sans-serif; color: #1c1c24; font-size: 10.6pt; line-height: 1.55; }
.cover { height: 255mm; display: flex; flex-direction: column; justify-content: space-between; padding: 22mm 14mm; color: #fff;
  background: radial-gradient(circle at 80% 10%, #ff6a3d55, transparent 45%), linear-gradient(150deg, #0b0b10 0%, #1d0b10 55%, #3a0a10 100%); page-break-after: always; border-radius: 6px; }
.cover .brand { font-size: 13pt; font-weight: 800; letter-spacing: .02em; } .cover .brand b { color: #e50914; }
.cover h1 { font-size: 30pt; line-height: 1.12; margin: 0 0 6mm; border: 0; color: #fff; }
.cover .sub { font-size: 13pt; color: #f3c7c0; max-width: 150mm; }
.cover .meta { font-size: 10.5pt; color: #d8d8e0; border-top: 1px solid #ffffff33; padding-top: 6mm; }
.cover .note { font-size: 9pt; color: #bdbdca; margin-top: 3mm; }
.toc { page-break-after: always; } .toc h2 { border: 0; } .toc ol { columns: 2; column-gap: 10mm; padding-left: 5mm; font-size: 10pt; } .toc li { margin: 1.2mm 0; break-inside: avoid; }
h1 { font-size: 17pt; color: #0b0b10; border-bottom: 3px solid #e50914; padding-bottom: 2mm; margin: 9mm 0 4mm; page-break-after: avoid; }
h1.section { page-break-before: always; margin-top: 0; }
h2 { font-size: 13pt; color: #3a0a10; margin: 6mm 0 2mm; page-break-after: avoid; }
p, li { orphans: 3; widows: 3; }
table { width: 100%; border-collapse: collapse; margin: 3mm 0 5mm; font-size: 9pt; page-break-inside: auto; }
tr { page-break-inside: avoid; } th { background: #15151d; color: #fff; text-align: left; padding: 2mm 2.4mm; font-weight: 600; }
td { border-bottom: 1px solid #e3e3ea; padding: 1.8mm 2.4mm; vertical-align: top; } tr:nth-child(even) td { background: #f7f7fa; }
code { font-family: "DejaVu Sans Mono", Consolas, monospace; font-size: 8.6pt; background: #f1f1f5; padding: .3mm 1mm; border-radius: 2px; }
pre { background: #0f0f15; color: #e8e8f0; padding: 3mm 4mm; border-radius: 4px; font-size: 8.2pt; white-space: pre-wrap; page-break-inside: avoid; }
pre code { background: none; color: inherit; padding: 0; }
blockquote { margin: 4mm 0; padding: 3mm 4mm; border-left: 4px solid #ff6a3d; background: #fff4ef; border-radius: 0 4px 4px 0; }
img { display: block; max-width: 100%; margin: 3mm auto 1mm; border: 1px solid #d8d8e0; border-radius: 4px; page-break-inside: avoid; }
.figcap { text-align: center; font-size: 8.6pt; color: #6a6a7a; margin-bottom: 5mm; }
.mermaid, pre.mermaid { display: flex; justify-content: center; margin: 4mm 0 6mm; page-break-inside: avoid; background: none; color: inherit; padding: 0; white-space: normal; }
.mermaid svg { max-width: 100% !important; height: auto; max-height: 215mm; }
a { color: #b00710; text-decoration: none; }
`;

function render(name) {
  let src = fs.readFileSync(path.join(SUB, `${name}.md`), "utf8");
  const fm = {};
  src = src.replace(/^---\n([\s\S]*?)\n---\n/, (_, body) => {
    for (const line of body.split("\n")) { const m = /^(\w+):\s*"?(.*?)"?$/.exec(line); if (m) fm[m[1]] = m[2]; }
    return "";
  });
  const headings = [...src.matchAll(/^# (.+)$/gm)].map((m) => m[1]);
  const renderer = new marked.Renderer();
  renderer.code = ({ text, lang }) => (lang === "mermaid" ? `<pre class="mermaid">${text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</pre>` : `<pre><code>${text.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</code></pre>`);
  let first = true;
  renderer.heading = ({ tokens, depth }) => {
    const t = marked.Parser.parseInline(tokens);
    if (depth === 1) { const cls = first ? "" : ' class="section"'; first = false; return `<h1${cls}>${t}</h1>`; }
    return `<h${depth}>${t}</h${depth}>`;
  };
  renderer.image = ({ href, text }) => `<img src="${href}" alt="${text}"><div class="figcap">${text}</div>`;
  // {width=35%} attributes after images
  src = src.replace(/!\[([^\]]*)\]\(([^)]+)\)\{width=(\d+)%\}/g, (_, alt, href, w) => `<img src="${href}" alt="${alt}" style="width:${w}%"><div class="figcap">${alt}</div>`);
  const body = marked.parse(src, { renderer, gfm: true });
  return `<!doctype html><html><head><meta charset="utf-8"><base href="${pathToFileURL(SUB + "/").href}"><style>${CSS}</style>
  <script src="${MERMAID}"></script></head><body>
  <section class="cover"><div class="brand"><b>Stream</b>Sphere</div>
    <div><h1>${fm.title?.replace("StreamSphere — ", "") ?? name}</h1><div class="sub">${fm.subtitle ?? ""}</div></div>
    <div class="meta">${fm.author ?? ""}<br>${fm.date ?? ""}<div class="note">All data is synthetic. Payments, CDN, storage and email are sandbox simulations.</div></div></section>
  <section class="toc"><h2>Contents</h2><ol>${headings.map((h) => `<li>${h.replace(/^\d+\.\s*/, "")}</li>`).join("")}</ol></section>
  ${body}
  <script>mermaid.initialize({ startOnLoad: false, theme: "neutral", securityLevel: "strict", flowchart: { useMaxWidth: true }, er: { useMaxWidth: true }, sequence: { useMaxWidth: true } });
  (async () => { const els = [...document.querySelectorAll(".mermaid")]; for (const [i, el] of els.entries()) { try { await mermaid.run({ nodes: [el] }); } catch (e) { document.body.dataset.ready = "err #" + i + ": " + el.textContent.slice(0, 60) + " :: " + e.message.slice(0, 200); return; } } document.body.dataset.ready = "1"; })();</script>
  </body></html>`;
}

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
for (const name of DOCS) {
  const htmlPath = path.join(SUB, `.${name}.html`);
  fs.writeFileSync(htmlPath, render(name));
  const page = await browser.newPage();
  await page.goto(pathToFileURL(htmlPath).href);
  await page.waitForFunction(() => document.body.dataset.ready, null, { timeout: 60000 });
  const state = await page.evaluate(() => document.body.dataset.ready);
  if (state !== "1") throw new Error(`${name}: mermaid failed: ${state}`);
  await page.pdf({
    path: path.join(SUB, `${name}.pdf`), format: "A4", printBackground: true, displayHeaderFooter: true,
    headerTemplate: `<div style="font-size:7pt;color:#888;width:100%;padding:0 16mm;text-align:right">StreamSphere · ${name.replace(/_/g, " ").toLowerCase()}</div>`,
    footerTemplate: `<div style="font-size:7pt;color:#888;width:100%;padding:0 16mm;display:flex;justify-content:space-between"><span>Release 1.0.0 · synthetic demo data</span><span>Page <span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`,
    margin: { top: "18mm", bottom: "18mm", left: "14mm", right: "14mm" },
  });
  await page.close();
  fs.unlinkSync(htmlPath);
  console.log(`wrote ${name}.pdf`);
}
await browser.close();
