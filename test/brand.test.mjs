// Tests for the January 2027 brand pass: the logo swap, the email layout and colours. The
// built-site checks read _site/ when it exists (npm run build) and always check the source templates.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

// ------------------------------------------------------------------ logo

test("logo: no android-chrome mark in the source templates", () => {
  const skip = new Set(["node_modules", "_site", ".git", ".design", "studio"]);
  const hits = [];
  const scan = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (skip.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (full === fileURLToPath(import.meta.url)) continue; // this file names the string it checks for
      if (entry.isDirectory()) scan(full);
      else if (/\.(njk|html|js|mjs|json|css|md)$/.test(entry.name) && !full.includes(`${path.sep}assets${path.sep}`)) {
        if (fs.readFileSync(full, "utf8").includes("android-chrome")) hits.push(path.relative(ROOT, full));
      }
    }
  };
  scan(ROOT);
  assert.deepEqual(hits, []);
});

test("logo: no android-chrome in the built site", () => {
  const site = path.join(ROOT, "_site");
  if (!fs.existsSync(path.join(site, "index.html"))) return; // nothing built in this checkout
  const hits = walk(site).filter((f) => f.endsWith(".html") && fs.readFileSync(f, "utf8").includes("android-chrome"));
  assert.deepEqual(hits.map((f) => path.relative(ROOT, f)), []);
});

test("logo: the lockup files exist at the sizes the pages use", () => {
  for (const rel of [
    "assets/logos/rainscope-logo-white-480.png",
    "assets/logos/rainscope-logo-white-1200.png",
    "assets/email/rainscope-logo-white.png",
    "assets/logos/rainscope-mark-white-192.png",
  ]) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), rel);
  }
});

test("logo: header and footer use the lockup image, not the old mark text", () => {
  const header = read("_includes/header.njk");
  const footer = read("_includes/footer.njk");
  for (const src of [header, footer]) {
    assert.ok(src.includes("rainscope-logo-white-480.png"));
    assert.ok(src.includes('alt="Rainscope"'));
  }
  assert.ok(!header.includes("siteName"), "header still prints the name as text");
});

test("logo: share image is 1200x630 and under 200 KB", () => {
  const file = path.join(ROOT, "assets/og-default.jpg");
  const bytes = fs.readFileSync(file);
  assert.ok(bytes.length < 200 * 1024, `og-default.jpg is ${bytes.length} bytes`);
  // JPEG SOF0/SOF2 marker carries height then width.
  let i = 2;
  while (i < bytes.length) {
    if (bytes[i] !== 0xff) { i++; continue; }
    const marker = bytes[i + 1];
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      assert.equal(bytes.readUInt16BE(i + 5), 630, "height");
      assert.equal(bytes.readUInt16BE(i + 7), 1200, "width");
      return;
    }
    i += 2 + bytes.readUInt16BE(i + 2);
  }
  assert.fail("no JPEG size marker found");
});

// ------------------------------------------------------------------ colours

test("colours: the rentals page body carries the rentals theme variables", () => {
  const css = read("css/rentals-v2.css");
  const block = css.slice(css.indexOf("body.rs {\n  --color-bg-base"), css.indexOf("body.rs {\n  --color-bg-base") + 600);
  for (const v of ["--color-bg-base: #0f1013", "--color-bg-dark: #090a0c", "--color-text-secondary: #9ea5b4", "--color-accent-text: #5cc4ea"]) {
    assert.ok(block.includes(v), v);
  }
});

test("colours: no #3db9e6 left in the source", () => {
  const hits = [];
  for (const f of walk(ROOT)) {
    if (/node_modules|[\\/]_site[\\/]|[\\/]\.git[\\/]|[\\/]\.design[\\/]|[\\/]studio[\\/]/.test(f)) continue;
    if (!/\.(njk|html|js|css|json|md)$/.test(f)) continue;
    if (fs.readFileSync(f, "utf8").includes("#3db9e6")) hits.push(path.relative(ROOT, f));
  }
  assert.deepEqual(hits, []);
});

test("colours: photo placeholder text is at least 4.5:1 on its blue background", () => {
  const lum = ([r, g, b]) => {
    const c = [r, g, b].map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const blend = (alpha, bg) => bg.map((v) => alpha * 255 + (1 - alpha) * v);
  const ratio = (a, b) => {
    const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  const css = read("css/rentals-v2.css");
  const m = css.match(/\.rs-ph span \{[^}]*rgba\(255,255,255,([.\d]+)\)/);
  assert.ok(m, "rs-ph span colour not found");
  const alpha = Number(m[1]);
  for (const bg of [[0x1a, 0x4f, 0x7c], [0x0e, 0x2c, 0x47]]) {
    assert.ok(ratio(blend(alpha, bg), bg) >= 4.5, `contrast ${ratio(blend(alpha, bg), bg).toFixed(2)} on ${bg}`);
  }
});

// ------------------------------------------------------------------ emails

const email = await import(pathToFileURL(path.join(ROOT, "lib/email.js")).href);

const sample = {
  name: "Ann Lee",
  email: "ann@example.com",
  label: "Corporate video",
  rows: [["Name", "Ann Lee"], ["Email", "ann@example.com"], ["Project details", "Shoot in March"]],
  source: "/filmworks/",
  landing: "/live/sound/",
  came: "google.com",
};

test("email: light layout colours and the dark bands", () => {
  const html = email.notificationEmail({ formName: "filmworks_project_planner", ...sample });
  for (const c of ["#e9eceb", "#ffffff", "#e3e7e6", "#050507", "#0094c6", "#007aa3", "#0f1013", "#2f3640", "#5f6774", "#a3abb3"]) {
    assert.ok(html.includes(c), `missing ${c}`);
  }
  assert.ok(html.includes("color-scheme\" content=\"light\""), "not light only");
  assert.ok(!html.includes("dark"), "dark mode markers remain");
  assert.ok(html.includes("border-radius:0"), "square corners");
  assert.ok(!/border-radius:(?!0)/.test(html), "rounded corners remain");
  // The old dark card and page colours are gone.
  for (const old of ["#071816", "#040c0b", "#0b0814", "#000000"]) assert.ok(!html.includes(old), `old colour ${old}`);
});

test("email: the logo is the white lockup image, 160 wide", () => {
  const html = email.notificationEmail({ formName: "filmworks_project_planner", ...sample });
  assert.ok(html.includes('src="https://rainscope.ca/assets/email/rainscope-logo-white.png"'));
  assert.ok(/width="160"[^>]*alt="Rainscope"|alt="Rainscope"[^>]*width="160"/.test(html));
});

test("email: the division names light only the enquiry's own division", () => {
  const filmworks = email.notificationEmail({ formName: "filmworks_project_planner", ...sample });
  const live = email.notificationEmail({ formName: "live_event_inquiry", ...sample });
  const band = (html) => html.slice(html.indexOf("FILMWORKS") - 400, html.indexOf("LIVE") + 60);
  assert.ok(band(filmworks).includes('color:#31e880">FILMWORKS'), "filmworks not lit");
  assert.ok(band(filmworks).includes('color:#7a838c">LIVE'), "live not grey on filmworks email");
  assert.ok(band(live).includes('color:#ba8fff">LIVE'), "live not lit");
  assert.ok(band(live).includes('color:#7a838c">FILMWORKS'), "filmworks not grey on live email");
});

test("email: footer carries the address with postal code and the hours", () => {
  for (const formName of ["filmworks_project_planner", "live_event_inquiry"]) {
    const html = email.notificationEmail({ formName, ...sample });
    assert.ok(html.includes("Unit 245, 1868 Glen Drive, Vancouver, BC V6A 4K4"), formName);
    assert.ok(html.includes("Monday and Friday 9 to 5, Tuesday to Thursday by appointment"), formName);
    const thanks = email.thankYouEmail(formName);
    assert.ok(thanks.includes("Unit 245, 1868 Glen Drive, Vancouver, BC V6A 4K4"), `thanks ${formName}`);
    assert.ok(thanks.includes("(604) 566-8855"), `thanks ${formName}`);
    assert.ok(thanks.includes("info@rainscope.ca"), `thanks ${formName}`);
  }
});

test("email: the two tri-colour lines are 4px and 3px", () => {
  const html = email.thankYouEmail("filmworks_project_planner");
  assert.ok(html.includes('height="4"') && html.includes("tri-line.png"));
  assert.ok(html.includes('height="3"'));
});

test("email: the button is #0094c6 with white text and square corners for both divisions", () => {
  for (const formName of ["filmworks_project_planner", "live_event_inquiry"]) {
    const html = email.thankYouEmail(formName);
    assert.ok(html.includes('bgcolor="#0094c6"'), formName);
    assert.ok(html.includes("color:#ffffff;text-decoration:none;border-radius:0"), formName);
  }
});

test("email: no green or lavender text on the white card", () => {
  const html = email.notificationEmail({ formName: "live_event_inquiry", ...sample });
  const card = html.slice(html.indexOf('bgcolor="#ffffff"'), html.indexOf('<tr><td bgcolor="#050507"'));
  assert.ok(!/color:#31e880|color:#ba8fff/.test(card), "accent text on white");
});

test("email: visitor text stays escaped", () => {
  const html = email.notificationEmail({
    formName: "filmworks_project_planner",
    ...sample,
    name: "<b>Mal</b>",
    label: "<i>x</i>",
    rows: [["Project details", "<script>alert(1)</script>"]],
  });
  assert.ok(!html.includes("<script>alert(1)"));
  assert.ok(!html.includes("<b>Mal</b>"));
  assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
});

// ------------------------------------------------------------------ copy

test("copy: the pricing page and the testimonial author have no em dash", () => {
  assert.ok(!read("pricing/index.html").includes("—"));
  assert.ok(!read("_includes/testimonials.njk").includes("—"));
});

test("rentals: the pop-up summary text is the light blue, not #0094c6", () => {
  const css = read("css/rentals-v2.css");
  const rule = css.match(/\.rs-q__change--pop summary \{[^}]*\}/);
  assert.ok(rule, "rule not found");
  assert.ok(!/color:\s*var\(--rs-blue\)/.test(rule[0]), rule[0]);
  assert.ok(/color:\s*var\(--rs-blue-soft\)/.test(rule[0]), rule[0]);
});

test("email: the card sits in an MSO 600px ghost table for Outlook", () => {
  const html = email.thankYouEmail("filmworks_project_planner");
  const open = '<!--[if mso]><table role="presentation" width="600" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->';
  const close = '<!--[if mso]></td></tr></table><![endif]-->';
  assert.ok(html.includes(open), "ghost table open missing");
  assert.ok(html.includes(close), "ghost table close missing");
  assert.ok(html.indexOf(open) < html.indexOf('bgcolor="#ffffff"'), "ghost opens after the card");
  assert.ok(html.indexOf(close) > html.indexOf('bgcolor="#050507"'), "ghost closes before the card ends");
});

// ------------------------------------------------------------------ SEO tickets 22 to 24

test("seo: service names in the structured data carry no division suffix", () => {
  const head = read("_includes/seo-head.njk");
  for (const name of ["Video Production", "Film Equipment Rentals", "Live Event Production"]) {
    assert.ok(head.includes(`"name": "${name}"`), name);
  }
  for (const old of ["Video Production: Filmworks", "Film Equipment Rentals: Rentals", "Live Production: Live"]) {
    assert.ok(!head.includes(old), old);
  }
});

test("email: thank-you promises a reply within 24 hours for both divisions", () => {
  for (const formName of ["filmworks_project_planner", "live_event_inquiry"]) {
    const html = email.thankYouEmail(formName);
    assert.ok(html.includes("within <strong"), formName);
    assert.ok(html.includes("24 hours</strong>"), formName);
    assert.ok(html.includes("Someone will reach out within 24 hours."), formName);
    assert.ok(!html.includes("1\u20132 days"), `old timing left in ${formName}`);
  }
});

test("footer: copyright year comes from buildYear, not the Sanity field", () => {
  const footer = read("_includes/footer.njk");
  assert.ok(footer.includes("{{ buildYear }}"), "footer does not use buildYear");
  assert.ok(!footer.includes("copyrightYear"), "footer still reads copyrightYear");
  assert.ok(read(".eleventy.js").includes('addGlobalData("buildYear"'), "buildYear global missing");
});
