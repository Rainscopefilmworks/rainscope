// Tests for the Discord enquiry card: lib/discord-card.js and how functions/api/contact.js posts it.
// Style of visit.test.mjs. The Pages Function runs with a stubbed globalThis.fetch, so nothing reaches
// Resend, the leads sheet or Discord.
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { enquiryCard } = await import(pathToFileURL(path.join(ROOT, "lib/discord-card.js")).href);
const contact = await import(pathToFileURL(path.join(ROOT, "functions/api/contact.js")).href);

const realFetch = globalThis.fetch;
const TIME = "2027-01-02T18:30:00.000Z";
const SOURCE = "/filmworks/ | first page /live/sound/ | from google.com";
// Discord's view of the text: backslash escapes removed.
const shown = (s) => s.replace(/\\([\\*_~`|><#+\-\[\]()@.])/g, "$1");
const CUT_EMAIL = "_Cut short. The full message is in the email._";

const filmworks = (extra = {}) => ({
  formName: "filmworks_project_planner",
  values: { name: "Ann", email: "ann@example.com", project_details: "Shoot in March" },
  service: "Narrative Film / Cinematic Collaboration",
  source: SOURCE,
  submittedAt: TIME,
  ...extra,
});
const live = (extra = {}) => ({
  formName: "live_event_inquiry",
  values: { name: "Bo", email: "bo@example.com", event_date: "2027-03-14", event_size: "120 guests" },
  service: "Live Event Production / AV",
  source: "/live/sound/",
  submittedAt: TIME,
  ...extra,
});
const rental = (extra = {}) => ({
  formName: "rental_quote_request",
  values: {
    name: "Cy", email: "cy@example.com", phone: "(604) 555-0199",
    pickup_date: "2027-01-10", dropoff_date: "2027-01-12", gear_and_notes: "2x Sony FX6\nTripod",
  },
  service: "Rental quote request",
  source: "/rentals/",
  submittedAt: TIME,
  ...extra,
});

// ------------------------------------------------------------ 1. one card per form

test("card: filmworks has heading, colour, every value, source and time", () => {
  const card = enquiryCard(filmworks());
  assert.deepEqual(Object.keys(card), ["embeds"]);
  const [e] = card.embeds;
  assert.deepEqual(Object.keys(e).sort(), ["color", "description", "footer", "timestamp"]);
  assert.equal(e.color, 0x31e880);
  assert.equal(e.timestamp, TIME);
  assert.equal(e.footer.text, `Rainscope Filmworks · Source: ${SOURCE}`);
  const d = shown(e.description);
  assert.ok(e.description.startsWith("🆕 **New Filmworks Project Enquiry**"), e.description);
  assert.ok(d.includes("**Customer:** Ann"));
  assert.ok(d.includes("📧 <ann@example.com>"));
  assert.ok(d.includes("📋 **Service:** Narrative Film / Cinematic Collaboration"));
  assert.ok(d.includes("💬 **Project Details:**\nShoot in March"));
});

test("card: live has heading, colour, event date and size, and no details group", () => {
  const card = enquiryCard(live());
  const e = card.embeds[0];
  assert.equal(e.color, 0xba8fff);
  assert.equal(e.footer.text, "Rainscope Live · Source: /live/sound/");
  const d = shown(e.description);
  assert.ok(e.description.startsWith("🆕 **New Live Event Enquiry**"));
  assert.ok(d.includes("**Event Date:** 2027-03-14"));
  assert.ok(d.includes("**Event Size:** 120 guests"));
  assert.ok(d.includes("📋 **Service:** Live Event Production / AV"));
  assert.ok(!d.includes("Details") && !d.includes("Gear and Notes"));
});

test("card: rental has heading, colour, pickup, return, phone, gear and notes", () => {
  const e = enquiryCard(rental()).embeds[0];
  assert.equal(e.color, 0x0094c6);
  assert.equal(e.footer.text, "Rainscope Rentals · Source: /rentals/");
  const d = shown(e.description);
  assert.ok(e.description.startsWith("🆕 **New Rental Quote Request**"));
  assert.ok(d.includes("📞 <+16045550199>"));
  assert.ok(d.includes("**Pickup:** 2027-01-10"));
  assert.ok(d.includes("**Return:** 2027-01-12"));
  assert.ok(d.includes("💬 **Gear and Notes:**\n2x Sony FX6\nTripod"));
});

test("card: the email warning comes first, then a blank line, with no title, fields or content", () => {
  const e = enquiryCard(filmworks({ warning: "Email did not send for this enquiry", fullCopyIn: "the leads sheet" })).embeds[0];
  assert.ok(e.description.startsWith("⚠️ **Email did not send for this enquiry**\n\n🆕 **New Filmworks"), e.description);
  assert.ok(!("title" in e) && !("fields" in e) && !("content" in enquiryCard(filmworks())));
});

// ------------------------------------------------------------ 2. no placeholder text without a phone

test("card: no phone gives no phone line, no placeholder and no blank label", () => {
  const e = enquiryCard(rental({ values: { ...rental().values, phone: "" } })).embeds[0];
  const d = e.description;
  assert.ok(!d.includes("📞"));
  assert.ok(!/Not provided|undefined|null/.test(d), d);
  assert.ok(!/\*\*(Customer|Pickup|Return|Service):\*\*\s*$/m.test(d), "a label with no value: " + d);
  assert.ok(!d.includes("\n\n\n"), "two blank lines in a row");
});

test("card: a missing phone key behaves the same as an empty one", () => {
  const values = { name: "Cy", email: "cy@example.com", pickup_date: "2027-01-10", dropoff_date: "2027-01-12", gear_and_notes: "Tripod" };
  const d = enquiryCard({ ...rental(), values }).embeds[0].description;
  assert.ok(!d.includes("📞") && !/undefined|Not provided/.test(d));
});

test("card: phone formats: 10 digits, 11 digits from 1, and +international; anything else is escaped text", () => {
  const phone = (p) => shown(enquiryCard(rental({ values: { ...rental().values, phone: p } })).embeds[0].description).match(/📞 (.*)/)[1];
  assert.equal(phone("604.555.0199"), "<+16045550199>");
  assert.equal(phone("1 604 555 0199"), "<+16045550199>");
  assert.equal(phone("+44 20 7946 0958"), "<+442079460958>");
  assert.equal(phone("call me soon"), "call me soon");
});

// ------------------------------------------------------------ 3. long messages

const LONG_CASES = {
  "4000 plain": "word ".repeat(800),
  "6000 plain": "word ".repeat(1200),
  "4000 asterisks": "*".repeat(4000),
  "6000 asterisks": "*".repeat(6000),
  "4000 emoji": "😀".repeat(2000),
  "6000 emoji": "😀".repeat(3000),
  "giant URL": "https://example.test/" + "a".repeat(6000),
};

for (const [name, text] of Object.entries(LONG_CASES)) {
  test(`card: ${name} message stays within 4096 and carries the cut note`, () => {
    for (const formName of ["filmworks_project_planner", "rental_quote_request"]) {
      const values = formName === "rental_quote_request"
        ? { name: "Cy", email: "cy@example.com", pickup_date: "2027-01-10", dropoff_date: "2027-01-12", gear_and_notes: text }
        : { name: "Ann", email: "ann@example.com", project_details: text };
      const e = enquiryCard({ formName, values, service: "Rental quote request", source: SOURCE, submittedAt: TIME, fullCopyIn: "the email" }).embeds[0];
      assert.ok(e.description.length <= 4096, `${formName}: description ${e.description.length}`);
      assert.ok(e.description.length + e.footer.text.length <= 6000, "total embed text over 6000");
      assert.ok(e.description.endsWith(CUT_EMAIL), "cut note missing");
      assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(e.description), "split surrogate pair");
    }
  });
}

test("card: a cut with no full copy elsewhere says only 'Cut short.'", () => {
  const e = enquiryCard(filmworks({ values: { name: "Ann", email: "ann@example.com", project_details: "*".repeat(6000) } })).embeds[0];
  assert.ok(e.description.length <= 4096);
  assert.ok(e.description.endsWith("\n\n_Cut short._"));
});

const rentalWith = (gear, fullCopyIn) =>
  enquiryCard({ formName: "rental_quote_request", values: { ...rental().values, gear_and_notes: gear }, service: "Rental quote request", source: SOURCE, submittedAt: TIME, fullCopyIn }).embeds[0].description;

test("card: with a full copy elsewhere, 1500 characters are not cut", () => {
  const d = rentalWith("%".repeat(1500), "the email");
  assert.equal((d.match(/%/g) || []).length, 1500);
  assert.ok(!d.includes("Cut short"), d.slice(-120));
});

test("card: with a full copy elsewhere, 1501 characters are cut to 1500 and carry the note", () => {
  const d = rentalWith("%".repeat(1501), "the email");
  assert.equal((d.match(/%/g) || []).length, 1500);
  assert.ok(d.endsWith(CUT_EMAIL), d.slice(-120));
});

test("card: with a full copy elsewhere, the 1500 cut goes back to the last space within 80 characters", () => {
  const d = rentalWith("%".repeat(1480) + " " + "%".repeat(100), "the leads sheet");
  assert.equal((d.match(/%/g) || []).length, 1480);
  assert.ok(d.endsWith("_Cut short. The full message is in the leads sheet._"));
});

test("card: with no copy elsewhere, more than 1500 characters are shown, up to 4096", () => {
  const d = rentalWith("%".repeat(3000), "");
  assert.ok((d.match(/%/g) || []).length > 1500, "still cut at 1500");
  assert.equal((d.match(/%/g) || []).length, 3000);
  assert.ok(!d.includes("Cut short"), d.slice(-120));
  assert.ok(d.length <= 4096);
});

test("card: a short message is not cut and has no note", () => {
  const e = enquiryCard(filmworks()).embeds[0];
  assert.ok(!e.description.includes("Cut short"));
});

// ------------------------------------------------------------ 4. escaping and mentions

const NASTY = "@everyone <@123> <@&1> [x](https://evil.test) ``` # big > q ||s|| <t:1:R>";

test("card: mention, markdown and timestamp characters are escaped in name and message", () => {
  const e = enquiryCard(rental({ values: { ...rental().values, name: "@everyone <@123> <@&1>", gear_and_notes: NASTY } })).embeds[0];
  const d = e.description;
  assert.ok(d.includes("**Customer:** \\@everyone \\<\\@123\\> \\<\\@&1\\>"), d);
  assert.ok(!d.includes("@everyone") || d.includes("\\@everyone"));
  assert.ok(d.includes("\\@everyone \\<\\@123\\> \\<\\@&1\\>"), d);
  assert.ok(!d.includes("[x](") && d.includes("\\[x\\]\\("), d);
  assert.ok(d.includes("\\`\\`\\`") && !d.includes("```"), d);
  assert.ok(!/^# /m.test(d) && d.includes("\\# big"), d);
  assert.ok(!/^> /m.test(d) && d.includes("\\> q"), d);
  assert.ok(d.includes("\\|\\|s\\|\\|"), d);
  assert.ok(!d.includes("<t:1:R>") && d.includes("\\<t:1:R\\>"), d);
});

test("card: http(s) URLs are left exactly as typed", () => {
  const d = enquiryCard(rental({ values: { ...rental().values, gear_and_notes: "see https://example.test/a_b*c?x=1 now" } })).embeds[0].description;
  assert.ok(d.includes("https://example.test/a_b*c?x=1"), d);
});

test("card: any line-start list number is escaped, URLs are not", () => {
  const notes = "1. lens\n2. body\n  10. x\nsee https://example.test/2. now";
  const d = enquiryCard(rental({ values: { ...rental().values, gear_and_notes: notes } })).embeds[0].description;
  assert.ok(d.includes("1\\. lens\n2\\. body\n  10\\. x"), d);
  assert.ok(d.includes("https://example.test/2. now"), d);
});

test("card: an email that is not a plain address is escaped, not turned into a tappable one", () => {
  const d = enquiryCard(rental({ values: { ...rental().values, email: "a@b" } })).embeds[0].description;
  assert.ok(!d.includes("<a@b>") && d.includes("📧 a\\@b"), d);
});

test("card: control characters are stripped and 3+ newlines become 2", () => {
  const d = enquiryCard(rental({ values: { ...rental().values, gear_and_notes: "a\u0007b\r\n\r\n\r\n\r\nc" } })).embeds[0].description;
  assert.ok(d.includes("ab\n\nc"), JSON.stringify(d));
  assert.ok(!d.includes("\u0007") && !d.includes("\n\n\n"));
});

// Server path: the same nasty values go through contact.js and out to Discord.
async function enquire(payload, { discord = 200 } = {}) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    calls.push({ url: u, init });
    if (u.startsWith("https://api.resend.com/emails")) return new Response(JSON.stringify({ id: "e1" }), { status: 200 });
    if (u.startsWith("https://apps.example.test/")) return new Response("ok", { status: 200 });
    if (u.startsWith("https://discord.com/")) {
      if (discord === "throw") throw new Error("socket hang up");
      return new Response(discord === 200 ? "{}" : "bad", { status: discord });
    }
    throw new Error("unexpected network call in test: " + u);
  };
  try {
    const request = new Request("https://rainscope.ca/api/contact", { method: "POST", body: JSON.stringify(payload) });
    const res = await contact.onRequestPost({
      request,
      env: { RESEND_API_KEY: "k", APPS_SCRIPT_URL: "https://apps.example.test/exec", DISCORD_BOT_TOKEN: "t", DISCORD_CHANNEL_ID: "1" },
    });
    const discordCall = calls.find((c) => c.url.startsWith("https://discord.com/"));
    return { status: res.status, body: await res.json(), discord: discordCall ? JSON.parse(discordCall.init.body) : null };
  } finally {
    globalThis.fetch = realFetch;
  }
}

const rentalPayload = (extra = {}) => ({
  form_name: "rental_quote_request",
  name: "@everyone <@123> <@&1>",
  email: "cy@example.com",
  phone: "",
  website: "",
  pickup_date: "2027-01-10",
  dropoff_date: "2027-01-12",
  gear_and_notes: NASTY,
  source: "/rentals/",
  ...extra,
});

test("server: mentions are escaped in name and message, and allowed_mentions parse is empty", async () => {
  const r = await enquire(rentalPayload());
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.deepEqual(r.discord.allowed_mentions, { parse: [] });
  assert.equal(r.discord.content, undefined);
  const d = r.discord.embeds[0].description;
  assert.ok(d.includes("\\@everyone \\<\\@123\\> \\<\\@&1\\>"), d);
  assert.ok(!d.includes("<@") && !/[^\\]@everyone/.test(d), d);
  assert.ok(!d.includes("[x](") && !d.includes("```"), d);
});

// ------------------------------------------------------------ 5. Discord failing

for (const discord of [400, 500, "throw"]) {
  test(`server: Discord ${discord} still gives 200 ok, with email and sheet true and discord false`, async () => {
    const r = await enquire(rentalPayload({ gear_and_notes: "Tripod" }), { discord });
    assert.equal(r.status, 200);
    assert.equal(r.body.ok, true);
    assert.deepEqual(r.body.routes, { email: true, sheet: true, discord: false });
  });
}

test("server: email failing shows the warning and names the leads sheet as the full copy", async () => {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    calls.push({ url: u, init });
    if (u.startsWith("https://api.resend.com/emails")) return new Response("no", { status: 500 });
    if (u.startsWith("https://apps.example.test/")) return new Response("ok", { status: 200 });
    if (u.startsWith("https://discord.com/")) return new Response("{}", { status: 200 });
    throw new Error("unexpected network call in test: " + u);
  };
  try {
    const request = new Request("https://rainscope.ca/api/contact", { method: "POST", body: JSON.stringify(filmworksPayload({ project_details: "*".repeat(6000) })) });
    const res = await contact.onRequestPost({ request, env: { RESEND_API_KEY: "k", APPS_SCRIPT_URL: "https://apps.example.test/exec", DISCORD_BOT_TOKEN: "t", DISCORD_CHANNEL_ID: "1" } });
    const body = await res.json();
    assert.equal(body.routes.email, false);
    const d = JSON.parse(calls.find((c) => c.url.startsWith("https://discord.com/")).init.body).embeds[0].description;
    assert.ok(d.startsWith("⚠️ **Email did not send for this enquiry**"), d);
    assert.ok(d.endsWith("_Cut short. The full message is in the leads sheet._"), d.slice(-120));
  } finally {
    globalThis.fetch = realFetch;
  }
});

function filmworksPayload(extra = {}) {
  return { form_name: "filmworks_project_planner", name: "Ann", email: "ann@example.com", website: "", source: "/filmworks/", project_type: "Music Video Production", project_details: "Shoot in March", ...extra };
}
