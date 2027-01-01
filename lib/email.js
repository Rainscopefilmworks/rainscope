// Branded HTML for the two emails the enquiry function sends.
// Table layout with inline styles and bgcolor attributes, so it holds up in Gmail, Outlook and Apple Mail,
// on phones, and when a client applies dark mode (the emails are dark already and say so with color-scheme).
// Outfit is the site's font; clients that can't load it fall back to Segoe UI / Helvetica / Arial.

export const BOOK_URL = "https://calendar.app.google/VmjSEbXg3UEqCeZW9";

const THEMES = {
  // Filmworks: spring green on dark evergreen (matches the site).
  filmworks: { accent: "#31e880", page: "#040c0b", card: "#071816", line: "#12302b", text: "#d4e4e0", muted: "#8fa8a4", onAccent: "#04120c" },
  // Live: lavender on black.
  live: { accent: "#ba8fff", page: "#000000", card: "#0b0814", line: "#251c3a", text: "#e3daf2", muted: "#b8a8d4", onAccent: "#12091f" },
};
const FONT = "'Outfit','Segoe UI',Helvetica,Arial,sans-serif";

export const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Live enquiries are signed "Rainscope"; Filmworks ones "Rainscope Filmworks".
// To put "Rainscope Filmworks" back on Live emails, change this one line.
export function brandNameFor(formName) {
  return formName === "live_event_inquiry" ? "Rainscope" : "Rainscope Filmworks";
}

export function themeFor(formName) {
  return formName === "live_event_inquiry" ? "live" : "filmworks";
}

function shell(t, preheader, inner) {
  return `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">
<link href="https://fonts.googleapis.com/css2?family=Outfit:wght@400;600;700&display=swap" rel="stylesheet">
<style>body{margin:0}a{color:${t.accent}}@media (max-width:620px){.pad{padding-left:22px!important;padding-right:22px!important}.h{font-size:24px!important}}</style>
</head>
<body style="margin:0;padding:0">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${t.card}">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" style="padding:16px 10px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="${t.card}" style="width:600px;max-width:100%;background:${t.card};border:1px solid ${t.line};border-radius:14px;overflow:hidden">
<tr><td>${triLine()}</td></tr>
<tr><td class="pad" style="padding:26px 36px 0">${brand(t)}</td></tr>
${inner}
<tr><td>${triLine()}</td></tr>
</table></td></tr></table></body></html>`;
}

// Smooth green > blue > lavender line, as on the site. A hosted image works in every client,
// including Outlook, which ignores CSS gradients. If images are blocked the cell shows solid blue.
function triLine() {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td height="3" bgcolor="#0094c6" style="height:3px;line-height:3px;font-size:0;background:#0094c6"><img src="https://rainscope.ca/assets/email/tri-line.png" width="600" height="3" alt="" style="display:block;width:100%;height:3px;border:0"></td></tr></table>`;
}

function brand(t) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="padding-right:10px"><a href="https://rainscope.ca"><img src="https://media.rainscope.ca/android-chrome-512x512.png" width="30" height="30" alt="" style="display:block;border:0"></a></td>
<td style="font-family:${FONT};font-size:20px;font-weight:600;letter-spacing:.2px;color:#ffffff"><a href="https://rainscope.ca" style="color:#ffffff;text-decoration:none">Rainscope</a></td></tr></table>`;
}

function button(t, href, label) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="${t.accent}" style="background:${t.accent};border-radius:8px"><a href="${esc(href)}" style="display:inline-block;padding:14px 28px;font-family:${FONT};font-size:16px;font-weight:700;color:${t.onAccent};text-decoration:none;border-radius:8px">${esc(label)}</a></td></tr></table>`;
}

// What the visitor gets. Fixed wording; nothing they typed appears in it.
export function thankYouEmail(formName) {
  const t = THEMES[themeFor(formName)];
  const brandName = brandNameFor(formName);
  const link = `color:${t.accent};text-decoration:none`;
  const inner = `
<tr><td class="pad" style="padding:26px 36px 8px;font-family:${FONT};color:${t.text};font-size:16px;line-height:1.65">
<h1 class="h" style="margin:0 0 16px;font-family:${FONT};font-size:28px;line-height:1.2;font-weight:700;color:#ffffff">Thanks for reaching out to ${brandName}!</h1>
<p style="margin:0 0 14px">We received your inquiry and we're excited to learn more about your project. One of our team members will reach out within the next <strong style="color:#ffffff">1–2 days</strong>.</p>
<p style="margin:0 0 22px">If you'd prefer to connect sooner, feel free to book a call with us at a time that works best for you:</p>
${button(t, BOOK_URL, "Book a Call")}
</td></tr>
<tr><td class="pad" style="padding:30px 36px 28px;font-family:${FONT};font-size:13px;line-height:1.7;color:${t.muted}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td height="1" bgcolor="${t.line}" style="height:1px;line-height:1px;font-size:0;background:${t.line}">&nbsp;</td></tr></table>
<p style="margin:16px 0 0"><strong style="color:#ffffff;font-weight:600">${brandName}</strong><br>
<a href="mailto:info@rainscope.ca" style="${link}">info@rainscope.ca</a> &nbsp;·&nbsp; <a href="tel:+16045668855" style="${link}">(604) 566-8855</a> &nbsp;·&nbsp; <a href="https://rainscope.ca" style="${link}">rainscope.ca</a><br>
<a href="https://maps.google.com/?q=1868+Glen+Drive+Unit+245+Vancouver+BC" style="color:${t.muted};text-decoration:none">Unit 245, 1868 Glen Drive, Vancouver, BC</a></p></td></tr>`;
  return shell(t, "We got your inquiry. Someone will reach out within 1–2 days.", inner);
}

// What the team gets at info@rainscope.ca for each enquiry. Visitor text is escaped.
export function notificationEmail({ formName, label, rows, source, name, email, landing, came }) {
  const t = THEMES[themeFor(formName)];
  const body = rows
    .map(
      ([l, v], i) =>
        `<tr><td class="pad" style="padding:${i ? 14 : 0}px 36px 0">
<div style="font-family:${FONT};font-size:11px;letter-spacing:1.4px;text-transform:uppercase;color:${t.muted}">${esc(l)}</div>
<div style="font-family:${FONT};font-size:16px;line-height:1.55;color:#ffffff;white-space:pre-wrap;margin-top:3px">${l === "Email" ? `<a href="mailto:${esc(v)}" style="color:${t.accent};text-decoration:none">${esc(v)}</a>` : esc(v)}</div></td></tr>`
    )
    .join("");
  const inner = `
<tr><td class="pad" style="padding:22px 36px 20px;font-family:${FONT}">
<div style="display:inline-block;background:${t.line};color:${t.accent};border-radius:999px;padding:4px 12px;font-size:12px;font-weight:600;letter-spacing:.6px;text-transform:uppercase">New enquiry</div>
<h1 class="h" style="margin:12px 0 0;font-size:26px;line-height:1.25;font-weight:700;color:#ffffff">${esc(label)}</h1>
<div style="margin-top:4px;font-size:14px;color:${t.muted}">from ${esc(name)}</div></td></tr>
${body}
<tr><td class="pad" style="padding:14px 36px 0;font-family:${FONT};font-size:14px;line-height:1.55;color:${t.muted}">First page: ${esc(landing)}. Came from: ${esc(came)}.</td></tr>
<tr><td class="pad" style="padding:26px 36px 8px">${button(t, `mailto:${email}`, `Reply to ${name.split(/\s+/)[0] || "them"}`)}</td></tr>
<tr><td class="pad" style="padding:14px 36px 26px;font-family:${FONT};font-size:12px;color:${t.muted}">${source ? `Sent from ${esc(source)} on rainscope.ca` : "Sent from rainscope.ca"}</td></tr>`;
  return shell(t, `${label} from ${name}`, inner);
}
