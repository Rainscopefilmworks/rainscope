// POST /api/contact — Filmworks and Live enquiry forms.
// Cloudflare Pages Function. Emails the enquiry through Resend and, if configured,
// also posts it to Discord. Returns a real error when nothing was delivered, so the
// page never shows "sent" for a message that was lost.
//
// Settings (Pages project → Settings → Variables and Secrets):
//   RESEND_API_KEY       required (secret)  Resend key with "Sending access"
//   CONTACT_TO           optional           where enquiries go (default info@rainscope.ca; comma-separate several)
//   CONTACT_FROM         optional           default "Rainscope Website <website@rainscope.ca>" (rainscope.ca is verified in Resend)
//   DISCORD_BOT_TOKEN    optional (secret)  Discord bot token; with DISCORD_CHANNEL_ID, posts a copy of each enquiry
//   DISCORD_CHANNEL_ID   optional           channel the bot posts in (the bot needs View Channel + Send Messages there)
//   THANK_YOU_DISABLED   optional           set to "true" to switch off the automatic thank-you to visitors
//   APPS_SCRIPT_URL      optional           Apps Script that logs rows to the "2026 Leads from site" sheet (default: the existing one)
//   The enquiry counts as received if email, the sheet or Discord confirms; the visitor sees an error only if all fail.

import { thankYouEmail, notificationEmail, brandNameFor } from "../../lib/email.js";

const FORMS = {
  filmworks_project_planner: {
    label: "Filmworks project enquiry",
    fields: [
      ["name", "Name", 120, true],
      ["email", "Email", 200, true],
      ["project_type", "Project focus", 200, true],
      ["project_details", "Project details", 4000, true],
    ],
  },
  live_event_inquiry: {
    label: "Live event enquiry",
    fields: [
      ["name", "Name", 120, true],
      ["email", "Email", 200, true],
      ["event_date", "Event date", 40, true],
      ["event_size", "Event size", 200, true],
    ],
  },
  // Gear quote request from /rentals/. Staff reply by email.
  rental_quote_request: {
    label: "Rental quote request",
    fields: [
      ["name", "Name", 200, true],
      ["email", "Email", 200, true],
      ["phone", "Phone", 40, false],
      ["pickup_date", "Pickup", 20, true],
      ["dropoff_date", "Dropoff", 20, true],
      ["gear_and_notes", "Gear and notes", 6000, true],
    ],
  },
};

const ALLOWED_ORIGINS = /^https:\/\/((www\.)?rainscope(filmworks)?\.(ca|com)|([a-z0-9-]+\.)?rainscope\.pages\.dev)$/;
const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });


export async function onRequestPost(ctx) {
  try {
    return await handle(ctx);
  } catch (e) {
    console.error("contact: unexpected error", String(e && e.stack || e));
    return json({ ok: false, error: "Server error", detail: String(e && e.message || e).slice(0, 200) }, 500);
  }
}

async function handle({ request, env, waitUntil }) {
  const origin = request.headers.get("Origin") || "";
  if (origin && !ALLOWED_ORIGINS.test(origin)) return json({ ok: false, error: "Not allowed" }, 403);

  let data;
  try {
    data = await request.json();
  } catch {
    return json({ ok: false, error: "Bad request" }, 400);
  }
  if (!data || typeof data !== "object") return json({ ok: false, error: "Bad request" }, 400);

  // Honeypot: bots fill hidden fields. Pretend success, send nothing.
  if (data.website) return json({ ok: true });

  const form = FORMS[data.form_name];
  if (!form) return json({ ok: false, error: "Unknown form" }, 400);

  const values = {};
  for (const [key, , max, required] of form.fields) {
    const v = typeof data[key] === "string" ? data[key].trim() : "";
    if (required && !v) return json({ ok: false, error: `Missing ${key}` }, 400);
    values[key] = v.slice(0, max);
  }
  if (!EMAIL_RE.test(values.email)) return json({ ok: false, error: "Invalid email" }, 400);

  const source = typeof data.source === "string" ? data.source.slice(0, 200) : "";
  const landing = cleanLanding(data.landing_page);
  const came = cleanCame(data.came_from);
  const originLabel = originText(source || "unknown", landing, came);
  const visitLine = `First page: ${landing}. Came from: ${came}.`;
  const subject = `${form.label}: ${values.name}`;
  const rows = form.fields.map(([key, label]) => [label, values[key]]).filter(([, v]) => v);
  const text = rows.map(([l, v]) => `${l}: ${v}`).join("\n") + `\n${visitLine}` + (source ? `\n\nSent from ${source}` : "");
  const html = notificationEmail({ formName: data.form_name, label: form.label, rows, source, name: values.name, email: values.email, landing, came });

  // Three routes, tried together: email, the leads sheet (Apps Script) and Discord.
  // The enquiry counts as received if ANY of them confirms. Only when all fail does the visitor see an error.
  const safe = (p) => p.catch((e) => { console.error("contact: route threw", String(e)); return false; });
  const [emailOk, sheetOk] = await Promise.all([
    safe(sendEmail(env, { subject, text, html, replyTo: values.email })),
    safe(logToSheet(env, data.form_name, values, originLabel)),
  ]);
  const serviceLabel = serviceFor(data.form_name, values);
  const lead = {
    name: values.name,
    service: serviceLabel,
    email: values.email,
    phone: values.phone,
    source: originLabel,
    details: data.form_name === "rental_quote_request"
      ? values.gear_and_notes
      : data.form_name === "live_event_inquiry"
      ? ["Live event production inquiry", `Contact: ${values.name}`, `Email: ${values.email}`, `Event date: ${values.event_date}`, `Event size: ${values.event_size}`].join("\n")
      : values.project_details,
  };
  const discordOk = await notifyDiscord(env, lead, emailOk ? "" : "⚠️ Email did not send for this enquiry");

  if (!emailOk && !sheetOk && !discordOk) {
    console.error("contact: every route failed");
    return json({ ok: false, error: "Delivery failed", routes: { email: emailOk, sheet: sheetOk, discord: discordOk } }, 500);
  }
  if (!emailOk) console.error("contact: email failed, saved via", sheetOk ? "sheet" : "", discordOk ? "discord" : "");

  // Automatic thank-you to the visitor, only once the enquiry itself is safely saved.
  // Rental quote requests get a personal reply from staff, so no automatic thank-you.
  if (waitUntil && data.form_name !== "rental_quote_request") waitUntil(sendThankYou(env, request, values.email, serviceLabel, data.form_name));
  return json({ ok: true, routes: { email: emailOk, sheet: sheetOk, discord: discordOk } });
}

// Visit fields from js/visit.js. Anything missing or odd is "unknown"; they never stop an enquiry.
const CAME_FROM_RE = /^[A-Za-z0-9.\- \/]{1,60}$/;
function cleanLanding(v) {
  return typeof v === "string" && v.startsWith("/") && v.length <= 150 && !/[?#]/.test(v) && !/[\x00-\x1f\x7f]/.test(v) ? v : "unknown";
}
function cleanCame(v) {
  return typeof v === "string" && CAME_FROM_RE.test(v) && v.trim() !== "" ? v : "unknown";
}

// The sheet's and Discord's Source: page, first page and where they came from, at most 200 characters.
// The first page is shortened first (ending in an ellipsis), then the page; came_from always stays whole.
function originText(page, landing, came) {
  const mid = " | first page ";
  const tail = ` | from ${came}`;
  const room = 200 - mid.length - tail.length;
  let shownPage = page;
  let shownLanding = landing;
  if (shownPage.length + shownLanding.length > room) {
    if (room - shownPage.length >= 2) {
      shownLanding = shownLanding.slice(0, room - shownPage.length - 1) + "…";
    } else {
      shownLanding = "…";
      shownPage = shownPage.slice(0, room - 2) + "…";
    }
  }
  return `${shownPage}${mid}${shownLanding}${tail}`;
}

// Fixed list so visitor text never reaches the subject line of the thank-you.
const SERVICE_LABELS = [
  "Narrative Film / Cinematic Collaboration",
  "High-End Commercial Campaign",
  "Corporate Production (Monthly Retainer)",
  "Corporate Video Project",
  "Brand Story Video",
  "Music Video Production",
  "Specialized Cinematography / Other",
];
function serviceFor(formName, values) {
  if (formName === "live_event_inquiry") return "Live Event Production / AV";
  if (formName === "rental_quote_request") return "Rental quote request";
  return SERVICE_LABELS.find((l) => l === values.project_type) || "Video Production";
}

// Abuse guard: a public form that emails whatever address is typed can be used to spam people.
// So: fixed wording, nothing from the visitor in the body, at most one thank-you per address per day,
// and a few per sender address per hour. Uses the edge cache, so it is per data centre and best effort.
async function sendThankYou(env, request, email, service, formName) {
  try {
    if (!env.RESEND_API_KEY || env.THANK_YOU_DISABLED === "true") return;
    const cache = caches.default;
    const hash = async (t) =>
      [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
    const emailKey = new Request(`https://thanks.invalid/e/${await hash(email.toLowerCase())}`);
    if (await cache.match(emailKey)) return;
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    const ipKey = new Request(`https://thanks.invalid/i/${await hash(ip)}`);
    const seen = Number((await (await cache.match(ipKey))?.text()) || 0);
    if (seen >= 3) return;
    const mk = (body, ttl) => new Response(body, { headers: { "Cache-Control": `max-age=${ttl}` } });
    await cache.put(emailKey, mk("1", 86400));
    await cache.put(ipKey, mk(String(seen + 1), 3600));

    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: env.CONTACT_FROM || "Rainscope Website <website@rainscope.ca>",
        to: [email],
        reply_to: "info@rainscope.ca",
        subject: `Thank You for Reaching Out Regarding - ${service} With ${brandNameFor(formName)}`,
        html: thankYouEmail(formName),
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) console.error("contact: thank-you failed", r.status, await r.text());
  } catch (e) {
    console.error("contact: thank-you failed", String(e));
  }
}

async function sendEmail(env, { subject, text, html, replyTo }) {
  if (!env.RESEND_API_KEY) {
    console.error("contact: RESEND_API_KEY is not set");
    return false;
  }
  const to = (env.CONTACT_TO || "info@rainscope.ca").split(",").map((s) => s.trim()).filter(Boolean);
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: env.CONTACT_FROM || "Rainscope Website <website@rainscope.ca>",
        to,
        reply_to: replyTo,
        subject,
        text,
        html,
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) console.error("contact: Resend failed", r.status, await r.text());
    return r.ok;
  } catch (e) {
    console.error("contact: Resend failed", String(e));
    return false;
  }
}

const APPS_SCRIPT_URL =
  "https://script.google.com/macros/s/AKfycbzMvRqqR_oA5YBljGVrkbpl3EFjQljEu-_uHaHwIJdQPdFw_jWvrxznR7ik-Lu_dURkdw/exec";

async function logToSheet(env, formName, v, source) {
  try {
    const fd = new FormData();
    const when = new Date().toLocaleString("sv-SE", { timeZone: "America/Vancouver" }).slice(0, 16);
    fd.set("form_name", formName);
    fd.set("name", v.name);
    fd.set("email", v.email);
    fd.set("source", source.slice(0, 200));
    fd.set("submitted_at", when);
    if (formName === "rental_quote_request") {
      fd.set("project_deadline", `${v.pickup_date} to ${v.dropoff_date}`);
      fd.set("project_details", `Phone: ${v.phone || "not given"}\n${v.gear_and_notes}`.slice(0, 5000));
      fd.append("services[]", "Rental quote request");
    } else if (formName === "live_event_inquiry") {
      fd.set("project_deadline", v.event_date);
      fd.set(
        "project_details",
        ["Live event production inquiry", `Contact: ${v.name}`, `Email: ${v.email}`, `Event date: ${v.event_date}`, `Event size: ${v.event_size}`].join("\n")
      );
      fd.append("services[]", "Live Event Production / AV");
    } else {
      fd.set("project_details", v.project_details);
      fd.set("project_type", v.project_type);
      fd.append("services[]", v.project_type);
    }
    // Apps Script saves the row, then answers the POST with a redirect to the script's output.
    // Follow that redirect by hand (a GET) and check that it is a real 200, not an HTML error page.
    const url = env.APPS_SCRIPT_URL || APPS_SCRIPT_URL;
    let r = await fetch(url, { method: "POST", body: fd, redirect: "manual", signal: AbortSignal.timeout(8000) });
    const loc = r.headers.get("Location");
    if (r.status >= 300 && r.status < 400 && loc && /^https:\/\/script\.google(usercontent)?\.com\//.test(loc)) {
      r = await fetch(loc, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(8000) });
    }
    const body = (await r.text()).slice(0, 2000);
    const failed =
      r.status !== 200 ||
      /<title>[^<]*(error|not found)/i.test(body) ||
      /Script function not found|unable to open the file|Authorization is required|\"(success|ok)\"\s*:\s*false/i.test(body);
    if (failed) {
      console.error("contact: sheet log failed", r.status, body.slice(0, 200));
      return false;
    }
    console.log("contact: sheet log ok", r.status, body.slice(0, 100).replace(/\s+/g, " "));
    return true;
  } catch (e) {
    console.error("contact: sheet log failed", String(e));
    return false;
  }
}

async function notifyDiscord(env, lead, prefix = "") {
  if (!env.DISCORD_BOT_TOKEN || !env.DISCORD_CHANNEL_ID) return false;
  const np = (v) => (v && String(v).trim()) || "Not provided";
  const when = new Date().toLocaleString("en-CA", { timeZone: "America/Vancouver", dateStyle: "medium", timeStyle: "short" });
  const details = np(lead.details).replace(/`/g, "'").slice(0, 1200);
  const fence = "`".repeat(3);
  const content =
    (prefix ? prefix + "\n" : "") +
    `🎬 **New Website Lead**\n` +
    `**Name:** ${np(lead.name)}\n**Service:** ${np(lead.service)}\n**Budget:** Not provided\n` +
    `**Email:** ${np(lead.email)}\n**Phone:** ${np(lead.phone)}\n**Website:** Not provided\n**Source:** ${np(lead.source)}\n\n` +
    `**Project Details:**\n${fence}\n${details}\n${fence}\n_Submitted: ${when}_`;
  try {
    const r = await fetch(`https://discord.com/api/v10/channels/${env.DISCORD_CHANNEL_ID}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bot ${env.DISCORD_BOT_TOKEN}`,
        "Content-Type": "application/json",
        "User-Agent": "DiscordBot (https://rainscope.ca, 1.0)",
      },
      body: JSON.stringify({ content: content.slice(0, 1990), allowed_mentions: { parse: [] } }),
    });
    if (!r.ok) console.error("contact: Discord failed", r.status);
    return r.ok;
  } catch {
    return false;
  }
}

export const onRequest = () => json({ ok: false, error: "Method not allowed" }, 405);
