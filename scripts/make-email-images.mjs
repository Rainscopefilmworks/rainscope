// Renders the pictures the enquiry emails show in their dark bands: assets/email/*.png.
// Gmail's dark mode on iPhone repaints plain colours but leaves images alone, so the logo and the
// division names are pictures with the band colour behind them, not styled text. Every file is saved
// opaque (no alpha channel), because a see-through PNG shows the mirrored colour behind it.
// Run: node scripts/make-email-images.mjs   (needs Playwright with Chromium; Google Fonts must be reachable)
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = path.join(ROOT, "assets", "email");
const LOGO = path.join(ROOT, "assets", "logos", "rainscope-logo-white-1200.png");
const BAND = "#050507";
const GREY = "#7a838c";
const SCALE = 3;
const FONT_LINK = `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@600;700&display=block">`;
const dataUri = (file) => `data:image/png;base64,${fs.readFileSync(file).toString("base64")}`;

// Each division's own colour on the dark band. Only the enquiry's own division is lit.
const ACCENT = { filmworks: "#31e880", rentals: "#0094c6", live: "#ba8fff" };

const divisionLine = (lit) => {
  const part = (name, key) => `<span style="color:${key === lit ? ACCENT[key] : GREY}">${name}</span>`;
  const slash = `<span style="color:${GREY}"> / </span>`;
  return `${part("FILMWORKS", "filmworks")}${slash}${part("RENTALS", "rentals")}${slash}${part("LIVE", "live")}`;
};

// Text jobs are measured, then cropped to the text's own width (trailing letter-spacing removed)
// and 16 CSS px high. The three division images share one width so they swap without a jump.
const TEXT_JOBS = [
  { file: "divisions-filmworks", html: divisionLine("filmworks"), weight: 600, size: 11, spacing: 1.5, group: "divisions" },
  { file: "divisions-rentals", html: divisionLine("rentals"), weight: 600, size: 11, spacing: 1.5, group: "divisions" },
  { file: "divisions-live", html: divisionLine("live"), weight: 600, size: 11, spacing: 1.5, group: "divisions" },
  { file: "rainscope-name-band", html: `<span style="color:#ffffff">RAINSCOPE</span>`, weight: 700, size: 12, spacing: 2, group: "name" },
];

const pageHtml = (body, extraCss = "") => `<!DOCTYPE html>
<html><head><meta charset="utf-8">${FONT_LINK}
<style>
  html, body { margin: 0; padding: 0; background: ${BAND}; }
  #frame { position: relative; height: 16px; overflow: hidden; background: ${BAND}; white-space: nowrap; }
  #t { position: absolute; left: 0; top: 0; white-space: nowrap; font-family: 'Space Grotesk', sans-serif;
    text-transform: uppercase; line-height: 16px; }
  ${extraCss}
</style></head><body>${body}</body></html>`;

const browser = await chromium.launch();
const written = [];
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 200 }, deviceScaleFactor: SCALE });

  // Load the Space Grotesk faces and refuse to go on if they did not arrive: a fallback font would
  // change the widths and look wrong in the email.
  async function loadFont(weight, size) {
    const faces = await page.evaluate(async (spec) => {
      await document.fonts.ready;
      return (await document.fonts.load(spec)).map((f) => f.status);
    }, `${weight} ${size}px 'Space Grotesk'`);
    if (!faces.length || faces.some((s) => s !== "loaded")) {
      throw new Error(`Space Grotesk ${weight} did not load (statuses: ${JSON.stringify(faces)})`);
    }
  }

  // Measure each text line's ink width (its advance minus the trailing letter-spacing).
  const widths = {};
  for (const job of TEXT_JOBS) {
    await page.setContent(pageHtml(`<div id="frame" style="width:2000px"><div id="t" style="font-weight:${job.weight};font-size:${job.size}px;letter-spacing:${job.spacing}px">${job.html}</div></div>`), { waitUntil: "load" });
    await loadFont(job.weight, job.size);
    const advance = await page.evaluate(() => document.getElementById("t").getBoundingClientRect().width);
    widths[job.file] = Math.ceil(advance - job.spacing);
  }

  // One shared width per group, so the three division images are the same size.
  const groupWidth = (group) => Math.max(...TEXT_JOBS.filter((j) => j.group === group).map((j) => widths[j.file]));

  for (const job of TEXT_JOBS) {
    const w = job.group === "divisions" ? groupWidth("divisions") : widths[job.file];
    await page.setContent(pageHtml(`<div id="frame" style="width:${w}px"><div id="t" style="font-weight:${job.weight};font-size:${job.size}px;letter-spacing:${job.spacing}px">${job.html}</div></div>`), { waitUntil: "load" });
    await loadFont(job.weight, job.size);
    written.push({ file: job.file, w, h: 16 });
    await page.locator("#frame").screenshot({ path: path.join(OUT_DIR, `${job.file}.png`) });
  }

  // The logo: the white lockup drawn at 160x35 on the band colour, contained so its proportions hold.
  await page.setContent(pageHtml(`<div id="frame" style="width:160px;height:35px;background:${BAND}"><img src="${dataUri(LOGO)}" alt="" style="display:block;width:160px;height:35px;object-fit:contain"></div>`, "#frame{height:35px}"), { waitUntil: "load" });
  await page.evaluate(() => Promise.all([...document.images].map((img) => img.complete ? null : new Promise((r) => { img.onload = img.onerror = r; }))));
  await page.locator("#frame").screenshot({ path: path.join(OUT_DIR, "rainscope-logo-band.png") });
  written.push({ file: "rainscope-logo-band", w: 160, h: 35 });
} finally {
  await browser.close();
}

// Verify every file: a PNG with no alpha channel (colour type 0, 2 or 3) and no transparency chunk.
for (const { file, w, h } of written) {
  const bytes = fs.readFileSync(path.join(OUT_DIR, `${file}.png`));
  const colourType = bytes[25];
  if (bytes.toString("latin1", 1, 4) !== "PNG") throw new Error(`${file}: not a PNG`);
  if (![0, 2, 3].includes(colourType)) throw new Error(`${file}: colour type ${colourType} has an alpha channel`);
  if (bytes.includes(Buffer.from("tRNS"))) throw new Error(`${file}: has a transparency chunk`);
  console.log(`[make-email-images] ${file}.png ${w}x${h} CSS px, ${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)} px, colour type ${colourType}`);
}
