// Branded HTML for the two emails the enquiry function sends.
// Light layout from the January 2027 brand guide (the app's "Design B"): a white card between two
// near-black bands, with the three-colour line on top and above the footer band.
// Table layout with inline styles and bgcolor attributes, so it holds up in Gmail, Outlook and Apple Mail,
// and on phones. color-scheme is light only. Inter and Space Grotesk load where the client allows; Arial is the fallback.
// Gmail's iPhone dark mode flips plain colours but leaves images and gradients alone, so the bands carry a
// gradient as well as their colour, and the logo and division names are opaque pictures (made by
// scripts/make-email-images.mjs). Text and buttons on the white card use each division's darker "ink",
// because the bright accents are hard to read on white.

export const BOOK_URL = "https://calendar.app.google/VmjSEbXg3UEqCeZW9";

// Colours from the guide's email section. Green and lavender appear only on the dark band, never as small text on white.
const C = {
  page: "#e9eceb",
  card: "#ffffff",
  edge: "#e3e7e6",
  tint: "#f4f6f7",
  band: "#050507",
  // Band text and the band's picture alt text. Readable on the band whether or not Gmail mirrors it.
  bandMuted: "#737c85",
  title: "#0f1013",
  body: "#2f3640",
  muted: "#5f6774",
  // Fallback colour behind the tri-colour line, shown when images are blocked.
  button: "#0094c6",
};
const BODY_FONT = "Inter,Arial,Helvetica,sans-serif";
const LABEL_FONT = "'Space Grotesk',Arial,Helvetica,sans-serif";
const LOGO_URL = "https://rainscope.ca/assets/email/rainscope-logo-band.png";
const NAME_URL = "https://rainscope.ca/assets/email/rainscope-name-band.png";
const TRI_URL = "https://rainscope.ca/assets/email/tri-line.png";
const ADDRESS_LINE = "Unit 245, 1868 Glen Drive, Vancouver, BC V6A 4K4";
const MAPS_URL = "https://maps.google.com/?q=1868+Glen+Drive+Unit+245+Vancouver+BC";
const HOURS_LINE = "Monday and Friday 9 to 5, Tuesday to Thursday by appointment";

// Pixel sizes of the band pictures. They must match what scripts/make-email-images.mjs prints.
const DIVISION_IMG = { w: 187, h: 16 };
const NAME_IMG = { w: 80, h: 16 };

// Each division's name picture on the band lights only that division (assets/email/divisions-<key>.png).
// ink: the darker colour for text, links and buttons on the white card.
const DIVISIONS = {
  filmworks: { ink: "#0b6b3c" },
  rentals: { ink: "#00698c" },
  live: { ink: "#4a2b96" },
};

export const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Live enquiries are signed "Rainscope"; Filmworks ones "Rainscope Filmworks".
// To put "Rainscope Filmworks" back on Live emails, change this one line.
export function brandNameFor(formName) {
  return formName === "live_event_inquiry" ? "Rainscope" : "Rainscope Filmworks";
}

// Which division an enquiry belongs to: it lights its own name in the top band and sets the card's ink.
export function themeFor(formName) {
  if (formName === "live_event_inquiry") return "live";
  if (formName === "rental_quote_request") return "rentals";
  return "filmworks";
}

const divisionUrl = (division) => `https://rainscope.ca/assets/email/divisions-${division}.png`;

function shell(division, preheader, inner) {
  const ink = DIVISIONS[division].ink;
  return `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light">
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&family=Space+Grotesk:wght@600&display=swap" rel="stylesheet">
<style>body{margin:0}a{color:${ink}}@media (max-width:620px){.pad{padding-left:22px!important;padding-right:22px!important}.h{font-size:24px!important}.band-cell{display:block!important;width:100%!important;box-sizing:border-box}.band-logo{padding-bottom:0!important}.band-nav{text-align:left!important;padding:14px 22px 22px!important}}</style>
</head>
<body style="margin:0;padding:0;background:${C.page}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${C.card}">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.page}" style="background:${C.page}"><tr><td align="center" style="padding:24px 10px">
<!--[if mso]><table role="presentation" width="600" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.card}" style="width:100%;max-width:600px;background:${C.card};border:1px solid ${C.edge};border-radius:0">
${bandRow(topBand(division))}
<tr><td>${triLine(4)}</td></tr>
${inner}
<tr><td>${triLine(3)}</td></tr>
${bandRow(footerBand())}
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`;
}

// A dark band row. The colour is set three ways (bgcolor, background, and a flat gradient): Gmail's iPhone
// dark mode repaints the plain colours but not the gradient, so the band stays dark either way.
function bandRow(inner) {
  return `<tr><td bgcolor="${C.band}" style="background:${C.band};background-image:linear-gradient(${C.band},${C.band})">${inner}</td></tr>`;
}

// Three-colour line: the hosted image (Outlook ignores CSS gradients); if images are blocked the cell shows solid blue.
// table-layout:fixed stops a blocked image's 600px width pushing the whole email past a phone's 390px.
function triLine(height) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="table-layout:fixed;width:100%"><tr><td height="${height}" bgcolor="${C.button}" style="height:${height}px;line-height:${height}px;font-size:0;background:${C.button};overflow:hidden"><img src="${TRI_URL}" width="600" height="${height}" alt="" style="display:block;width:100%;max-width:100%;height:${height}px;border:0"></td></tr></table>`;
}

// Dark band at the top: the white logo picture on the left, the division names picture on the right.
// The names are one picture with only the enquiry's own division lit, so Gmail cannot mirror its colours.
function topBand(division) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td class="pad band-cell band-logo" valign="middle" style="padding:22px 36px"><a href="https://rainscope.ca" style="text-decoration:none"><img src="${LOGO_URL}" width="160" height="35" alt="Rainscope" style="display:block;border:0;width:160px;height:35px;font-family:Arial,Helvetica,sans-serif;font-size:20px;font-weight:bold;color:${C.bandMuted}"></a></td>
<td class="pad band-cell band-nav" valign="middle" align="right" style="padding:22px 36px 22px 0"><img src="${divisionUrl(division)}" width="${DIVISION_IMG.w}" height="${DIVISION_IMG.h}" alt="Filmworks / Rentals / Live" style="display:inline-block;border:0;width:${DIVISION_IMG.w}px;height:${DIVISION_IMG.h}px;font-family:${LABEL_FONT};font-size:11px;font-weight:600;color:${C.bandMuted}"></td>
</tr></table>`;
}

// Footer band: name picture, address with postal code, hours.
function footerBand() {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td class="pad" style="padding:20px 36px;font-family:${BODY_FONT};font-size:12px;line-height:1.6;color:${C.bandMuted}">
<img src="${NAME_URL}" width="${NAME_IMG.w}" height="${NAME_IMG.h}" alt="RAINSCOPE" style="display:block;border:0;width:${NAME_IMG.w}px;height:${NAME_IMG.h}px;margin:0 0 6px;font-family:${LABEL_FONT};font-size:12px;font-weight:bold;color:${C.bandMuted}">
<a href="${MAPS_URL}" style="color:${C.bandMuted};text-decoration:underline">${ADDRESS_LINE}</a><br>
${HOURS_LINE}
</td></tr></table>`;
}

function hairline() {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td height="1" bgcolor="${C.edge}" style="height:1px;line-height:1px;font-size:0;background:${C.edge}">&nbsp;</td></tr></table>`;
}

// Square button in the division's ink with white text. Flat colour only, no gradient: the fill and the
// white text are then mirrored together by Gmail's dark mode, so the text stays readable.
function button(href, label, ink) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="${ink}" style="background:${ink};border-radius:0"><a href="${esc(href)}" style="display:inline-block;padding:14px 28px;font-family:${BODY_FONT};font-size:15px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:0">${esc(label)}</a></td></tr></table>`;
}

// What the visitor gets. Fixed wording; nothing they typed appears in it.
export function thankYouEmail(formName) {
  const division = themeFor(formName);
  const ink = DIVISIONS[division].ink;
  const brandName = brandNameFor(formName);
  const link = `color:${ink};text-decoration:none`;
  const inner = `
<tr><td class="pad" style="padding:30px 36px 8px;font-family:${BODY_FONT};color:${C.body};font-size:15px;line-height:1.6">
<h1 class="h" style="margin:0 0 16px;font-family:${BODY_FONT};font-size:28px;line-height:1.2;font-weight:700;color:${C.title}">Thanks for reaching out to ${brandName}!</h1>
<p style="margin:0 0 14px">We received your inquiry and we're excited to learn more about your project. One of our team members will reach out within <strong style="color:${C.title}">24 hours</strong>.</p>
<p style="margin:0 0 22px">If you'd prefer to connect sooner, feel free to book a call with us at a time that works best for you:</p>
${button(BOOK_URL, "Book a Call", ink)}
</td></tr>
<tr><td class="pad" style="padding:28px 36px 30px;font-family:${BODY_FONT};font-size:13px;line-height:1.7;color:${C.muted}">
${hairline()}
<p style="margin:16px 0 0"><strong style="color:${C.title};font-weight:600">${brandName}</strong><br>
<a href="mailto:info@rainscope.ca" style="${link}">info@rainscope.ca</a> &nbsp;·&nbsp; <a href="tel:+16045668855" style="${link}">(604) 566-8855</a> &nbsp;·&nbsp; <a href="https://rainscope.ca" style="${link}">rainscope.ca</a></p></td></tr>`;
  return shell(division, "We got your inquiry. Someone will reach out within 24 hours.", inner);
}

// What the team gets at info@rainscope.ca for each enquiry. Visitor text is escaped.
export function notificationEmail({ formName, label, rows, source, name, email, landing, came }) {
  const division = themeFor(formName);
  const ink = DIVISIONS[division].ink;
  const body = rows
    .map(
      ([l, v], i) =>
        `<tr><td class="pad" style="padding:${i ? 16 : 0}px 36px 0">
<div style="font-family:${LABEL_FONT};font-size:11px;font-weight:600;letter-spacing:2px;text-transform:uppercase;color:${C.muted}">${esc(l)}</div>
<div style="font-family:${BODY_FONT};font-size:15px;line-height:1.6;color:${C.body};white-space:pre-wrap;margin-top:3px">${l === "Email" ? `<a href="mailto:${esc(v)}" style="color:${ink};text-decoration:none">${esc(v)}</a>` : esc(v)}</div></td></tr>`
    )
    .join("");
  const inner = `
<tr><td class="pad" style="padding:26px 36px 20px;font-family:${BODY_FONT}">
<div style="display:inline-block;background:${C.tint};color:${ink};border-radius:0;padding:4px 10px;font-family:${LABEL_FONT};font-size:11px;font-weight:600;letter-spacing:2px;text-transform:uppercase">New enquiry</div>
<h1 class="h" style="margin:12px 0 0;font-family:${BODY_FONT};font-size:28px;line-height:1.2;font-weight:700;color:${C.title}">${esc(label)}</h1>
<div style="margin-top:6px;font-family:${BODY_FONT};font-size:15px;line-height:1.6;color:${C.muted}">from ${esc(name)}</div></td></tr>
${body}
<tr><td class="pad" style="padding:20px 36px 0;font-family:${BODY_FONT};font-size:13px;line-height:1.6;color:${C.muted}">First page: ${esc(landing)}. Came from: ${esc(came)}.</td></tr>
<tr><td class="pad" style="padding:22px 36px 0">${button(`mailto:${email}`, `Reply to ${name.split(/\s+/)[0] || "them"}`, ink)}</td></tr>
<tr><td class="pad" style="padding:20px 36px 28px;font-family:${BODY_FONT};font-size:12px;line-height:1.6;color:${C.muted}">${source ? `Sent from ${esc(source)} on rainscope.ca` : "Sent from rainscope.ca"}</td></tr>`;
  return shell(division, `${label} from ${name}`, inner);
}
