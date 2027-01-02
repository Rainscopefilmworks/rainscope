// Renders assets/og-default.jpg (1200x630), the default share image.
// Run: node scripts/make-og-image.mjs   (needs Playwright with Chromium; Google Fonts must be reachable)
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "assets", "og-default.jpg");
const LOCKUP = path.join(ROOT, "assets", "logos", "rainscope-logo-white-1200.png");
const MARK = path.join(ROOT, "assets", "logos", "rainscope-mark-white-192.png");
const dataUri = (file) => `data:image/png;base64,${fs.readFileSync(file).toString("base64")}`;

const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Outfit:wght@600&family=Space+Grotesk:wght@500&display=block">
<style>
  html, body { margin: 0; width: 1200px; height: 630px; overflow: hidden; background: #050507; }
  .card { position: relative; width: 1200px; height: 630px; overflow: hidden; background: #050507; }
  .glow { position: absolute; inset: 0; pointer-events: none;
    background:
      radial-gradient(ellipse 42% 52% at 14% 104%, rgba(49,232,128,.30), transparent 72%),
      radial-gradient(ellipse 46% 56% at 50% 110%, rgba(0,148,198,.30), transparent 72%),
      radial-gradient(ellipse 42% 52% at 86% 104%, rgba(186,143,255,.30), transparent 72%); }
  .mark { position: absolute; left: 50%; top: 50%; width: 760px; height: 760px; opacity: .06;
    transform: translate(-50%, -50%); }
  .content { position: absolute; inset: 0; display: flex; flex-direction: column;
    align-items: center; justify-content: center; gap: 34px; }
  .lockup { display: block; width: 640px; height: auto; }
  .row { display: flex; align-items: center; gap: 44px; font-family: 'Outfit', sans-serif;
    font-weight: 600; font-size: 34px; color: #f4f6f8; }
  .item { display: flex; align-items: center; gap: 14px; }
  .dot { width: 14px; height: 14px; border-radius: 50%; display: inline-block; }
  .blue { background: #0094c6; } .green { background: #31e880; } .lav { background: #ba8fff; }
  .place { font-family: 'Space Grotesk', sans-serif; font-weight: 500; font-size: 20px;
    letter-spacing: .36em; color: rgba(255,255,255,.55); padding-left: .36em; text-transform: uppercase; }
</style></head>
<body>
<div class="card">
  <img class="mark" src="${dataUri(MARK)}" alt="">
  <div class="glow"></div>
  <div class="content">
    <img class="lockup" src="${dataUri(LOCKUP)}" alt="Rainscope">
    <div class="row">
      <span class="item"><i class="dot blue"></i>Rentals</span>
      <span class="item"><i class="dot green"></i>Filmworks</span>
      <span class="item"><i class="dot lav"></i>Live AV</span>
    </div>
    <div class="place">Vancouver, BC</div>
  </div>
</div>
</body></html>`;

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  await page.setContent(html, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => Promise.all([...document.images].map((img) => img.complete ? null : new Promise((r) => { img.onload = img.onerror = r; }))));
  await page.screenshot({ path: OUT, type: "jpeg", quality: 90 });
  console.log(`[make-og-image] Wrote ${path.relative(ROOT, OUT)}`);
} finally {
  await browser.close();
}
