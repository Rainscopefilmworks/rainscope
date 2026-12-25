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
//   APPS_SCRIPT_URL      optional           Apps Script that logs rows to the "2026 Leads from site" sheet (default: the existing one)
//   The enquiry counts as received if email, the sheet or Discord confirms; the visitor sees an error only if all fail.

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
};

const ALLOWED_ORIGINS = /^https:\/\/((www\.)?rainscope(filmworks)?\.(ca|com)|([a-z0-9-]+\.)?rainscope\.pages\.dev)$/;
const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export async function onRequestPost(ctx) {
  try {
    return await handle(ctx);
  } catch (e) {
    console.error("contact: unexpected error", String(e && e.stack || e));
    return json({ ok: false, error: "Server error", detail: String(e && e.message || e).slice(0, 200) }, 500);
  }
}

async function handle({ request, env }) {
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
  const subject = `${form.label}: ${values.name}`;
  const rows = form.fields.map(([key, label]) => [label, values[key]]);
  const text = rows.map(([l, v]) => `${l}: ${v}`).join("\n") + (source ? `\n\nSent from ${source}` : "");
  const html =
    `<h2 style="margin:0 0 12px">${esc(form.label)}</h2><table cellpadding="6" style="border-collapse:collapse">` +
    rows.map(([l, v]) => `<tr><td style="vertical-align:top;color:#666"><b>${esc(l)}</b></td><td style="white-space:pre-wrap">${esc(v)}</td></tr>`).join("") +
    `</table>` + (source ? `<p style="color:#888">Sent from ${esc(source)}</p>` : "");

  // Three routes, tried together: email, the leads sheet (Apps Script) and Discord.
  // The enquiry counts as received if ANY of them confirms. Only when all fail does the visitor see an error.
  const safe = (p) => p.catch((e) => { console.error("contact: route threw", String(e)); return false; });
  const [emailOk, sheetOk] = await Promise.all([
    safe(sendEmail(env, { subject, text, html, replyTo: values.email })),
    safe(logToSheet(env, data.form_name, values, source)),
  ]);
  const discordOk = await notifyDiscord(env, form.label, rows, emailOk ? "" : "⚠️ Email did not send for this enquiry");

  if (!emailOk && !sheetOk && !discordOk) {
    console.error("contact: every route failed");
    return json({ ok: false, error: "Delivery failed", routes: { email: emailOk, sheet: sheetOk, discord: discordOk }, sheetInfo: lastSheetInfo }, 500);
  }
  if (!emailOk) console.error("contact: email failed, saved via", sheetOk ? "sheet" : "", discordOk ? "discord" : "");
  return json({ ok: true, routes: { email: emailOk, sheet: sheetOk, discord: discordOk } });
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

let lastSheetInfo = "";

async function logToSheet(env, formName, v, source) {
  try {
    const fd = new FormData();
    const when = new Date().toLocaleString("sv-SE", { timeZone: "America/Vancouver" }).slice(0, 16);
    fd.set("form_name", formName);
    fd.set("name", v.name);
    fd.set("email", v.email);
    fd.set("source", source.slice(0, 200));
    fd.set("submitted_at", when);
    if (formName === "live_event_inquiry") {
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
    lastSheetInfo = `${r.status} ${body.slice(0, 120).replace(/\s+/g, " ")}`;
    const failed =
      r.status !== 200 ||
      /<title>[^<]*(error|not found)/i.test(body) ||
      /TypeError|ReferenceError|Exception|Script function not found|\"?(success|ok)\"?\s*:\s*false/i.test(body);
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

async function notifyDiscord(env, label, rows, prefix = "") {
  if (!env.DISCORD_BOT_TOKEN || !env.DISCORD_CHANNEL_ID) return false;
  const body = rows.map(([l, v]) => `**${l}:** ${v}`).join("\n").slice(0, 1800);
  try {
    const r = await fetch(`https://discord.com/api/v10/channels/${env.DISCORD_CHANNEL_ID}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bot ${env.DISCORD_BOT_TOKEN}`,
        "Content-Type": "application/json",
        "User-Agent": "DiscordBot (https://rainscope.ca, 1.0)",
      },
      body: JSON.stringify({ content: `${prefix ? prefix + "\n" : ""}**New ${label}**\n${body}`, allowed_mentions: { parse: [] } }),
    });
    if (!r.ok) console.error("contact: Discord failed", r.status);
    return r.ok;
  } catch {
    return false;
  }
}

export const onRequest = () => json({ ok: false, error: "Method not allowed" }, 405);
