// Builds the /rentals/ pages on the server: the gear cards, department links and page text are in
// the HTML before any script runs, so search engines and slow phones get them right away.
// js/rentals-v2.js then takes over for search, sorting, dates and "Add". The card markup here
// mirrors cardHTML() and groupCardHTML() in js/rentals-v2-core.js: change both together.
import { enabled, getCatalog } from "./rentals-data.js";

const DOMAIN = "https://rainscope.ca";
const PAGE = 24; // cards shown first on /rentals/, same as PAGE in js/rentals-v2.js
const APP_TIMEOUT_MS = 4000;

// Search titles for the departments we most want found. Any other department gets the general one.
// Titles stay at 60 characters or less.
const TITLES = {
  lighting: "Lighting Rental in Vancouver: Film & Video | Rainscope",
  grip: "Grip Rental in Vancouver: Film & Video | Rainscope",
  cameras: "Camera Rental in Vancouver: Film & Video | Rainscope",
  "lenses-and-optics": "Lens Rental in Vancouver: Film & Video | Rainscope",
};

// Department names that read badly with "rentals in Vancouver" added, so the heading is set here.
const HEADINGS = {
  cameras: "Camera rentals in Vancouver",
  "lenses-and-optics": "Lens rentals in Vancouver",
};

// Wording written by hand for a department, used instead of the automatic text.
const COPY = {
  // SEO ticket 16: search descriptions written by hand (the intro under the heading stays automatic).
  cameras: {
    description: "Rent cinema and mirrorless cameras in Vancouver from Rainscope. Prices online, weekends bill 1 day. Includes Red Komodo 6k, Sony FX3 and Sony A7 IV.",
  },
  "lenses-and-optics": {
    description: "Rent lenses in Vancouver from Rainscope. Prices online, weekends bill 1 day. Includes DZOFilm Pictor 20-55mm and 50-125mm T2.8 Super35 Zoom.",
  },
  grip: {
    description: "Rent C-stands, sandbags, fabrics, frames and flags in Vancouver from Rainscope. Prices online, weekends bill 1 day. Pick up at 1868 Glen Drive.",
    intro: "Rent C-stands, sandbags, fabrics, frames, flags and rigging. Pick up at Unit 245, 1868 Glen Drive. Weekends bill 1 day.",
  },
};

// Search description of the all-gear page, /rentals/ (SEO ticket 16).
export const ALL_GEAR_DESCRIPTION = "Rent lighting, grip, cameras, lenses and audio gear in Vancouver from Rainscope. See day rates and order online. Pick up at 1868 Glen Drive.";

export function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// Cuts text at a whole word so it fits a search result.
export function clip(text, max) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max + 1);
  const at = cut.lastIndexOf(" ");
  return (at > 0 ? cut.slice(0, at) : t.slice(0, max)).replace(/[\s,;:.·-]+$/, "");
}

// Search title for a gear page (SEO ticket 12). A gear name is never cut. First version that fits in 60 characters:
// a) "[name] rental, Vancouver | Rainscope", b) "[name] rental, Vancouver", c) a hand-written short title below,
// d) "[name] rental", or the full name alone. Anything that still doesn't fit needs a short title added here.
export const TITLE_MAX = 60;
// Keyed by the item's address name (slug), which the feed keeps when an item's display name is corrected.
export const SHORT_TITLES = {
  "blackmagic-design-pocket-cinema-camera-6k-pro": "Blackmagic Pocket Cinema Camera 6K Pro rental, Vancouver",
  "laowa-nanomorphs-kit-27mm-35mm-50mm-and-65mm": "Laowa Nanomorphs Kit 27/35/50/65mm rental, Vancouver",
  "shape-full-play-rechargeable-battery-98-wh-v-mount": "SHAPE Full Play 98Wh V-Mount Battery rental, Vancouver",
  "dzofilm-pictor-20-55mm-and-50-125mm-t28-super35-zoom": "DZOFilm Pictor 20-55/50-125mm T2.8 S35 rental, Vancouver",
  "smallrig-parabolic-softbox-85cm-ra-d85-set": "SmallRig RA-D85 85cm Parabolic Softbox Set rental, Vancouver",
  "fps-cine-90cm35-lantern-softbox-l90-set": "FPS Cine L90 90cm Lantern Softbox Set rental, Vancouver",
  "pepper-stand-with-counter-weighted-boom-arm": "Pepper Stand, Counter-Weighted Boom Arm rental, Vancouver",
  "holly-land-mars-x-i-pad-mini-director-monitor-kit": "Hollyland Mars X + iPad mini Monitor Kit rental, Vancouver",
  "angelbird-cfast-20-card-reader-with-usb-c-to-usb-c-cable": "Angelbird CFast 2.0 Card Reader, USB-C rental, Vancouver",
  "blackmagic-design-micro-converter-bidirectional-sdihdmi-3g": "Blackmagic Micro BiDirectional SDI/HDMI 3G rental, Vancouver",
  // SEO ticket 14
  "neewer-130cm51-parabolic-umbrella-reflector-ns2u-set": "Neewer NS2U 130cm Parabolic Umbrella Set rental, Vancouver",
  "cb10-compact-battery-powered-loudspeaker-system": "CB10 Battery-Powered Loudspeaker rental, Vancouver",
};
export function gearTitle(name, slug) {
  const n = String(name || "").replace(/\s+/g, " ").trim();
  const a = n + " rental, Vancouver | Rainscope";
  const b = n + " rental, Vancouver";
  if (a.length <= TITLE_MAX) return a;
  if (b.length <= TITLE_MAX) return b;
  const c = SHORT_TITLES[slug];
  if (c && c.length <= TITLE_MAX) return c;
  const d = n + " rental";
  return d.length <= TITLE_MAX ? d : n;
}

// Splits text into sentences at . ? or ! followed by a space and a capital letter or digit, but not after a
// short word that is usually an abbreviation ("approx. 25 lbs", "No. 5"). "f/2.8" and "5.5 in" have no space after the dot.
const ABBREVIATIONS = /(^|\s)(approx|no|nos|vs|etc|ca|max|min|ft|in|lb|lbs|oz|mm|cm|dr|mr|mrs|ms|st|w|incl|dia|ave)$/i;
export function sentences(text) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  const out = [];
  let start = 0;
  const re = /[.!?]\s+(?=[A-Z0-9"\u201c])/g;
  let m;
  while ((m = re.exec(t))) {
    const before = t.slice(start, m.index);
    if (m[0][0] === "." && ABBREVIATIONS.test(before)) continue;
    out.push(t.slice(start, m.index + 1));
    start = m.index + m[0].length;
  }
  if (start < t.length) out.push(t.slice(start));
  return out;
}

// Shortens a sentence that is too long: cut at a whole word, small words left hanging at the end ("for", "a", "and")
// and an unclosed bracket are dropped, and "…" shows it carries on. A comma or full stop would make it read as finished.
const HANGING = /\s+(a|an|the|and|or|but|for|to|of|with|at|on|in|by|from|that|so|as|is|are|can|your|you|its|it|into|than)$/i;
export function trimmedSentence(sentence, room) {
  const stop = (t) => t.replace(/[\s,;:.!?-]+$/, "");
  let cut = stop(clip(sentence, room - 1));
  const open = cut.lastIndexOf("(");
  if (open > -1 && cut.indexOf(")", open) === -1) cut = stop(cut.slice(0, open));
  while (HANGING.test(cut)) cut = stop(cut.replace(HANGING, ""));
  return cut + "\u2026";
}

// Search description for a gear page: "Rent the <name> in Vancouver from Rainscope. <plain sentence> From $<day rate> a day."
// 155 characters at most, cut at a whole word. A rewritten description is a fun sentence then a plain one, so the plain
// sentence is the second; a one-sentence description is used whole. Empty, or only the item name: left out.
// The day rate is left out when there isn't one.
export function gearMetaDescription(item, max = 155) {
  const parts = sentences(item.description);
  const same = (x) => String(x).toLowerCase().replace(/[^a-z0-9]+/g, "");
  let plain = (parts.length > 1 ? parts[1] : parts[0] || "").trim();
  if (!plain || same(plain) === same(item.name)) plain = "";
  if (plain && !/[.!?]$/.test(plain)) plain += ".";
  const tail = item.dayCents ? "From $" + (item.dayCents % 100 ? (item.dayCents / 100).toFixed(2) : String(item.dayCents / 100)) + " a day." : "";
  const lead = (name) => "Rent the " + name + " in Vancouver from Rainscope.";
  const join = (...bits) => bits.filter(Boolean).join(" ");
  let name = String(item.name || "").replace(/\s+/g, " ").trim();
  // A very long name gives up its end before the price does.
  const room = max - join(lead(""), tail).length - 1;
  if (name.length > room) name = clip(name, Math.max(room, 10));
  const base = join(lead(name), tail);
  if (plain) {
    const space = max - base.length - 1;
    if (join(lead(name), plain, tail).length <= max) return join(lead(name), plain, tail);
    if (space >= 25) {
      const cut = trimmedSentence(plain, space);
      if (cut.length >= 20) return join(lead(name), cut, tail);
    }
  }
  return base;
}

const money = (cents) => "$" + (cents % 100 ? (cents / 100).toFixed(2) : String(cents / 100));
const itemUrl = (i) => "/rentals/" + i.departmentSlug + "/" + i.slug + "/";
const deptUrl = (slug) => "/rentals/" + encodeURIComponent(slug) + "/";

const ICON_CAMERA = '<svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.4" aria-hidden="true"><rect x="3" y="7" width="13" height="11" rx="1.5"></rect><path d="m16 11 5-3v9l-5-3"></path><circle cx="9.5" cy="12.5" r="2.5"></circle></svg>';
const ICON_PLUS = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M12 5v14M5 12h14"></path></svg>';

// Same grouping and "most rented" order as the page script, so nothing moves when it takes over.
export function listing(data) {
  const items = (data.items || []).map((x, i) => ({ ...x, _i: i }));
  const bySlug = new Map(items.map((x) => [x.slug, x]));
  let all = items;
  for (const g of data.groups || []) {
    const opts = (g.options || [])
      .filter((o) => bySlug.has(o.slug))
      .map((o) => ({ item: bySlug.get(o.slug), label: o.label || bySlug.get(o.slug).name }))
      .sort((a, b) => (a.item.dayCents || 0) - (b.item.dayCents || 0));
    if (opts.length < 2) continue;
    const inGroup = new Set(opts.map((o) => o.item.slug));
    const f = opts[0].item;
    all = all.filter((x) => !inGroup.has(x.slug));
    all.push({
      isGroup: true, slug: "group-" + g.slug, name: g.name, optionLabel: g.optionLabel, options: opts, imageUrl: g.imageUrl || null,
      departmentSlug: f.departmentSlug, subcategorySlug: f.subcategorySlug, _i: f._i,
      timesRented: opts.reduce((n, o) => n + (o.item.timesRented || 0), 0),
    });
  }
  return all.sort((a, b) => (b.timesRented || 0) - (a.timesRented || 0) || a._i - b._i);
}

// List cards use the app's 800-wide copy; only our own photo route gets ?w=800.
function thumbUrl(url) {
  if (typeof url !== "string" || !url.startsWith("/api/app/website/photo/") || url.includes("?")) return url;
  return url + "?w=800";
}

// hidden: the card sits past the first PAGE cards on /rentals/ and "Show more" reveals it (CSS: .rs-card[hidden]).
export function cardHTML(card, hidden) {
  const o = card.isGroup ? card.options[0].item : card;
  const url = esc(itemUrl(o));
  // A group's own photo (if the app has one) shows instead of its first option's photo.
  const pic = card.isGroup && card.imageUrl ? { imageUrl: card.imageUrl, name: card.name } : o;
  const photo = pic.imageUrl
    ? '<img src="' + esc(thumbUrl(pic.imageUrl)) + '" alt="' + esc(pic.name) + '" loading="lazy" decoding="async">'
    : '<span class="rs-ph">' + ICON_CAMERA + "<span>Photo coming soon</span></span>";
  const picker = card.isGroup
    ? '<select class="rs-opt" data-opts="' + esc(card.slug) + '" aria-label="Choose ' + esc(card.optionLabel || "option") + '">' +
      card.options.map((x) => '<option value="' + esc(x.item.slug) + '">' + esc(x.label) + " · " + money(x.item.dayCents || 0) + "</option>").join("") + "</select>"
    : "";
  // The other options of a group: plain links to their own pages (hidden; the picker shows them in the script).
  const optlinks = card.isGroup
    ? '<span class="rs-optlinks" hidden>' + card.options.slice(1).map((x) => '<a href="' + esc(itemUrl(x.item)) + '">' + esc(x.item.name) + "</a>").join("") + "</span>"
    : "";
  const price = o.priceOnRequest ? "Ask us" : money(o.dayCents) + "<small> / day</small>";
  return (
    '<article class="rs-card' + (card.isGroup ? " rs-card--group" : "") + '"' + (hidden ? " hidden" : "") + ">" +
    '<a class="rs-card__media" href="' + url + '" tabindex="-1" aria-hidden="true">' + photo + "</a>" +
    '<div class="rs-card__body">' +
    (card.isPackage ? '<span class="rs-tag">Package</span>' : "") +
    '<div class="rs-card__row"><h2 class="rs-card__name"><a href="' + url + '">' + esc(card.name) + "</a></h2>" +
    '<button type="button" class="rs-add" data-add="' + esc(o.slug) + '" aria-label="Add ' + esc(o.name) + ' to quote" aria-pressed="false"' + (o.priceOnRequest ? " disabled" : "") + ">" +
    ICON_PLUS + '<span class="rs-add__t">Add</span></button></div>' + picker + optlinks +
    '<div class="rs-card__row rs-card__row--base"><span class="rs-price"' + (card.isGroup ? " data-gprice" : "") + ">" + price + "</span></div>" +
    "</div></article>"
  );
}

export function deptsHTML(data, total, current) {
  const rows = [{ slug: "all", name: "All gear", count: total }].concat(data.departments || []);
  return rows.map((d) =>
    '<a class="rs-dept" href="' + (d.slug === "all" ? "/rentals/" : esc(deptUrl(d.slug))) + '" data-dept="' + esc(d.slug) + '"' +
    (d.slug === current ? ' aria-current="page"' : "") + "><span>" + esc(d.name) + '</span><span class="rs-dept__n">' + d.count + "</span></a>"
  ).join("");
}

// Phones: the department button shows the open department, and its subcategories sit in a row under it.
// Mirrors renderDepts() in js/rentals-v2.js: change both together.
export function deptButtonHTML(name, count) {
  return esc(name) + ' <span class="rs-dept__n">' + count + "</span>";
}
export function subChipsHTML(dept, currentSub) {
  if (!dept || !(dept.subcategories || []).length) return "";
  return '<a class="rs-dept" href="' + esc(deptUrl(dept.slug)) + '" data-dept="' + esc(dept.slug) + '"' + (currentSub ? "" : ' aria-current="page"') +
    '><span>All</span><span class="rs-dept__n">' + dept.count + "</span></a>" +
    dept.subcategories.map((s) =>
      '<button type="button" class="rs-dept rs-dept--sub" data-dept="' + esc(dept.slug) + '" data-sub="' + esc(s.slug) + '"' +
      (currentSub === s.slug ? ' aria-current="page"' : "") + "><span>" + esc(s.name) + '</span><span class="rs-dept__n">' + s.count + "</span></button>"
    ).join("");
}

// Everything here comes from the catalogue or the rental terms on the site, so it can't go out of date.
export function deptText(dept, cards) {
  const label = HEADINGS[dept.slug] || dept.name + " rentals in Vancouver";
  const names = cards.filter((c) => !c.priceOnRequest).slice(0, 3).map((c) => c.name);
  const join = (n) => (n.length > 1 ? n.slice(0, -1).join(", ") + " and " + n[n.length - 1] : n[0] || "");
  const list = join(names);
  // The search description names as many items as fit in 155 characters.
  const start = "Rent " + dept.name.toLowerCase() + " gear in Vancouver from Rainscope. Prices online, weekends bill 1 day.";
  const description = [3, 2, 1].map((n) => names.length >= n && start + " Includes " + join(names.slice(0, n)) + ".").find((d) => d && d.length <= 155) || clip(start, 155);
  const general = label + " | Rainscope";
  return {
    title: TITLES[dept.slug] || (general.length <= 60 ? general : clip(dept.name, 25) + " rentals in Vancouver | Rainscope"),
    h1: label,
    description: (COPY[dept.slug] || {}).description || description,
    intro: (COPY[dept.slug] || {}).intro || ((list ? "Rent " + list + (cards.length > names.length ? ", plus more " + dept.name.toLowerCase() + " gear" : "") + ". " : "") +
      "Pick up at Unit 245, 1868 Glen Drive. Weekends bill 1 day."),
  };
}

const json = (v) => JSON.stringify(v).replace(/</g, "\\u003c");

async function catalogue(env, ip) {
  let timer;
  try {
    return await Promise.race([
      getCatalog({ env, range: null, ip }),
      new Promise((_, no) => { timer = setTimeout(() => no(new Error("app_timeout")), APP_TIMEOUT_MS); }),
    ]);
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// deptSlug null = the main /rentals/ page.
export async function rentalsPage({ request, env, deptSlug }) {
  const url = new URL(request.url);
  const tpl = await env.ASSETS.fetch(new URL("/rentals/", url).toString());
  const html = await tpl.text();
  const page = (body, status) => {
    const headers = new Headers(tpl.headers);
    headers.delete("ETag"); // the gear changes without a new site build
    headers.delete("Content-Length");
    return new Response(body, { status, headers });
  };
  // Holiday closure: the page has no gear grid, so departments go to the closed sign.
  if (!html.includes('id="rs-grid"')) {
    return deptSlug ? Response.redirect(new URL("/rentals/", url).toString(), 302) : page(html, tpl.status);
  }

  const data = await catalogue(env, request.headers.get("CF-Connecting-IP"));
  // App slow or down: send the page as built and let its script try again.
  if (!data) return page(html, deptSlug ? 503 : 200);

  const departments = data.departments || [];
  const dept = deptSlug && departments.find((d) => d.slug === deptSlug);
  if (deptSlug && !dept) { // the site's own "page not found"
    const missing = await env.ASSETS.fetch(request);
    return new Response(missing.body, { status: 404, headers: missing.headers });
  }

  const cards = listing(data);
  const inDept = (slug) => cards.filter((c) => c.departmentSlug === slug);
  const copy = Object.fromEntries(departments.map((d) => [d.slug, deptText(d, inDept(d.slug))]));
  const homeTitle = (html.match(/<title>([^<]*)<\/title>/) || [])[1] || "";
  const shown = dept ? inDept(dept.slug) : cards; // /rentals/ sends every card; those past the first PAGE are hidden

  const set = (attr, value) => ({ element: (el) => { el.setAttribute(attr, value); } });
  const text = (value) => ({ element: (el) => { el.setInnerContent(value); } });
  const raw = (value) => ({ element: (el) => { el.setInnerContent(value, { html: true }); } });

  // The questions on the main page aren't on department pages, so their search data isn't either.
  const source = dept
    ? html.replace(/<script type="application\/ld\+json">(?:(?!<\/script>)[\s\S])*?"FAQPage"[\s\S]*?<\/script>/, '<script type="application/ld+json" id="rs-dept-ld"></script>')
    : html;
  let out = new HTMLRewriter()
    .on("#rs-grid", raw(shown.map((c, i) => cardHTML(c, !dept && i >= PAGE)).join("")))
    .on("#rs-depts", raw(deptsHTML(data, cards.length, dept ? dept.slug : "all")))
    .on("#rs-deptbtn-v", raw(dept ? deptButtonHTML(dept.name, dept.count) : deptButtonHTML("All gear", cards.length)))
    .on("script#rs-dept-copy", raw(json({ depts: copy, homeTitle })));
  const chips = subChipsHTML(dept, "");
  if (chips) out = out.on("#rs-subchips", { element: (el) => { el.removeAttribute("hidden"); el.setInnerContent(chips, { html: true }); } });

  if (dept) {
    out = out.on("section.rs-faq", { element: (el) => { el.remove(); } }); // the questions are for /rentals/ only
    const t = copy[dept.slug];
    const canonical = DOMAIN + deptUrl(dept.slug);
    out = out
      .on("title", text(t.title))
      .on('meta[name="description"]', set("content", t.description))
      .on('link[rel="canonical"]', set("href", canonical))
      .on('meta[property="og:title"], meta[name="twitter:title"]', set("content", t.title))
      .on('meta[property="og:description"], meta[name="twitter:description"]', set("content", t.description))
      .on('meta[property="og:url"]', set("content", canonical))
      .on("#rs-h1", text(t.h1))
      .on("#rs-title", raw(esc(dept.name) + '<span class="rs-wide"> rentals in Vancouver</span>'))
      .on("#rs-intro", { element: (el) => { el.removeAttribute("hidden"); el.setInnerContent(t.intro); } })
      .on("script#rs-dept-ld", raw(json({
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Rentals", item: DOMAIN + "/rentals/" },
          { "@type": "ListItem", position: 2, name: dept.name, item: canonical },
        ],
      })));
  }
  else {
    out = out
      .on('meta[name="description"]', set("content", ALL_GEAR_DESCRIPTION))
      .on('meta[property="og:description"], meta[name="twitter:description"]', set("content", ALL_GEAR_DESCRIPTION));
  }
  return out.transform(page(source, 200));
}

export { enabled };
