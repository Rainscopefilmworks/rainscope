// Tests for the two enquiry forms posted as plain HTML (no JavaScript): functions/api/contact.js.
// The same forms also post JSON from js/google-forms.js; those tests show a plain post reaches the
// same email, leads sheet and Discord copy. Every outbound call goes through a stubbed fetch, so
// nothing reaches Resend, the leads sheet or Discord.
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const contact = await import(pathToFileURL(path.join(ROOT, "functions/api/contact.js")).href);
const realFetch = globalThis.fetch;
const SHEET = "https://apps.example.test/exec";
const ENV = {
  RESEND_API_KEY: "test-key",
  APPS_SCRIPT_URL: SHEET,
  DISCORD_BOT_TOKEN: "test-token",
  DISCORD_CHANNEL_ID: "123",
};

// Stub for every outbound call the function can make. Any other URL fails the test.
function stubFetch(calls) {
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    calls.push({ url: u, init });
    if (u.startsWith("https://api.resend.com/emails")) {
      return new Response(JSON.stringify({ id: "e1" }), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (u.startsWith(SHEET)) return new Response("ok", { status: 200 });
    if (u.startsWith("https://discord.com/")) return new Response("{}", { status: 200 });
    throw new Error("unexpected network call in test: " + u);
  };
}

// Sends one request to the Function with the stubbed fetch in place.
async function send(request, env = ENV) {
  const calls = [];
  stubFetch(calls);
  try {
    const res = await contact.onRequestPost({ request, env });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* HTML */ }
    return {
      status: res.status,
      type: res.headers.get("Content-Type") || "",
      text,
      json,
      calls,
      mail: calls.find((c) => c.url.startsWith("https://api.resend.com")),
      sheet: calls.find((c) => c.url.startsWith(SHEET)),
      discord: calls.find((c) => c.url.startsWith("https://discord.com")),
    };
  } finally {
    globalThis.fetch = realFetch;
  }
}

// A plain HTML form post, as the browser sends it with the form's own fields.
function plainPost(fields, { headers = {}, multipart = false } = {}) {
  const h = { Referer: "https://rainscope.ca/filmworks/", ...headers };
  if (multipart) {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.append(k, v);
    return new Request("https://rainscope.ca/api/contact", { method: "POST", headers: h, body: fd });
  }
  const body = new URLSearchParams(fields).toString();
  return new Request("https://rainscope.ca/api/contact", {
    method: "POST",
    headers: { ...h, "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
}

// The same enquiry as js/google-forms.js builds it for the JSON path.
function jsonPayload(fields) {
  const window = { location: { pathname: fields.__path } };
  const ctx = vm.createContext({ window, console });
  vm.runInContext(src("js/google-forms.js"), ctx, { filename: "js/google-forms.js" });
  const formEls = {};
  for (const [k, v] of Object.entries(fields)) {
    if (k.startsWith("__")) continue;
    formEls[k] = { value: v };
  }
  const form = { id: fields.__id, elements: formEls };
  return window.GoogleForms.buildPayload(form);
}

const FILMWORKS = {
  __id: "project-planner-form",
  __path: "/filmworks/",
  form_name: "filmworks_project_planner",
  name: "Ann Example",
  email: "ann@example.com",
  website: "",
  type: "narrative",
  details: "Shoot in March, two days.",
};
const LIVE = {
  __id: "live-consultation-form",
  __path: "/live/sound/",
  form_name: "live_event_inquiry",
  name: "Jordan Lee",
  email: "jordan@company.com",
  website: "",
  event_date: "2027-03-14",
  scope: "medium",
};

// Plain form fields (the names the form posts), without the JavaScript-only helpers.
const plainFields = (f) => {
  const out = {};
  for (const [k, v] of Object.entries(f)) if (!k.startsWith("__")) out[k] = v;
  return out;
};

// The JSON path builds the same enquiry as the plain form, with the visit fields unknown.
const jsonFor = (f) => {
  const p = jsonPayload(f);
  return { ...p, source: f.__path, landing_page: "unknown", came_from: "unknown" };
};

// The email the Function sent, as an object.
const mailOf = (r) => JSON.parse(r.mail.init.body);

// Drop the only fields that differ by moment of sending.
const withoutTime = (o) => JSON.parse(JSON.stringify(o, (k, v) => (k === "submitted_at" || k === "timestamp" ? undefined : v)));

// ------------------------------------------------------------ same result as the JSON path

for (const [label, fields] of [["Filmworks", FILMWORKS], ["Live", LIVE]]) {
  test(`${label}: a plain post reaches email, sheet and Discord with the same content as the JSON path`, async () => {
    const json = await send(new Request("https://rainscope.ca/api/contact", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://rainscope.ca" },
      body: JSON.stringify(jsonFor(fields)),
    }));
    const plain = await send(plainPost(plainFields(fields), { headers: { Referer: "https://rainscope.ca" + fields.__path } }));

    assert.equal(json.status, 200, json.text);
    assert.equal(plain.status, 200, plain.text);
    assert.equal(plain.type, "text/html; charset=utf-8");
    assert.ok(plain.mail && plain.sheet && plain.discord, "all three routes were called");

    assert.equal(mailOf(plain).subject, mailOf(json).subject);
    assert.equal(mailOf(plain).text, mailOf(json).text);
    assert.equal(mailOf(plain).html, mailOf(json).html);
    assert.deepEqual(mailOf(plain).to, mailOf(json).to);
    assert.equal(mailOf(plain).reply_to, mailOf(json).reply_to);

    const sheetFields = (call) => [...call.init.body.entries()].filter(([k]) => k !== "submitted_at");
    assert.deepEqual(sheetFields(plain.sheet), sheetFields(json.sheet));

    assert.deepEqual(withoutTime(JSON.parse(plain.discord.init.body)), withoutTime(JSON.parse(json.discord.init.body)));
  });
}

test("Filmworks: the plain post maps type to the project focus label and details to project details", async () => {
  const r = await send(plainPost(plainFields(FILMWORKS)));
  assert.equal(r.status, 200);
  assert.equal(r.sheet.init.body.get("project_type"), "Narrative Film / Cinematic Collaboration");
  assert.equal(r.sheet.init.body.get("project_details"), "Shoot in March, two days.");
  assert.deepEqual(r.sheet.init.body.getAll("services[]"), ["Narrative Film / Cinematic Collaboration"]);
});

test("Live: the plain post maps scope to the event size label", async () => {
  const r = await send(plainPost(plainFields(LIVE)));
  assert.equal(r.status, 200);
  assert.equal(r.sheet.init.body.get("project_deadline"), "2027-03-14");
  assert.equal(r.sheet.init.body.get("project_details").includes("Event size: Mid-Size Corporate or Performance (100-500 guests)"), true);
});

test("a multipart plain post works the same as urlencoded", async () => {
  const r = await send(plainPost(plainFields(FILMWORKS), { multipart: true }));
  assert.equal(r.status, 200, r.text);
  assert.equal(r.sheet.init.body.get("project_type"), "Narrative Film / Cinematic Collaboration");
});

test("the source of a plain post is the Referer's path; a Referer from another host is unknown", async () => {
  const ok = await send(plainPost(plainFields(FILMWORKS), { headers: { Referer: "https://www.rainscope.ca/live/sound/?x=1" } }));
  assert.equal(ok.sheet.init.body.get("source"), "/live/sound/ | first page unknown | from unknown");
  const foreign = await send(plainPost(plainFields(FILMWORKS), { headers: { Referer: "https://example.com/filmworks/" } }));
  assert.equal(foreign.sheet.init.body.get("source"), "unknown | first page unknown | from unknown");
});

// ------------------------------------------------------------ refusals and errors

test("a plain post with a missing required field gets a 400 HTML page and sends nothing", async () => {
  const fields = plainFields(FILMWORKS);
  delete fields.name;
  const r = await send(plainPost(fields));
  assert.equal(r.status, 400);
  assert.equal(r.type, "text/html; charset=utf-8");
  assert.ok(r.text.includes("Please check the form"));
  assert.equal(r.calls.length, 0);
});

test("a missing project focus (no type) is a 400, not a default label", async () => {
  const fields = plainFields(FILMWORKS);
  delete fields.type;
  const r = await send(plainPost(fields));
  assert.equal(r.status, 400);
  assert.equal(r.calls.length, 0);
});

test("a missing event size on the Live form is a 400", async () => {
  const fields = plainFields(LIVE);
  fields.scope = "";
  const r = await send(plainPost(fields));
  assert.equal(r.status, 400);
  assert.equal(r.calls.length, 0);
});

test("a bad email gets a 400 HTML page and sends nothing", async () => {
  const r = await send(plainPost({ ...plainFields(FILMWORKS), email: "not-an-email" }));
  assert.equal(r.status, 400);
  assert.equal(r.calls.length, 0);
});

test("an unknown form name is a 400 HTML page", async () => {
  const r = await send(plainPost({ ...plainFields(FILMWORKS), form_name: "something_else" }));
  assert.equal(r.status, 400);
  assert.equal(r.calls.length, 0);
});

test("a post with no form name at all is a 400 HTML page", async () => {
  const fields = plainFields(FILMWORKS);
  delete fields.form_name;
  const r = await send(plainPost(fields));
  assert.equal(r.status, 400);
  assert.equal(r.calls.length, 0);
});

test("a filled honeypot gets the success page and sends nothing", async () => {
  const r = await send(plainPost({ ...plainFields(FILMWORKS), website: "http://spam.example" }));
  assert.equal(r.status, 200);
  assert.equal(r.type, "text/html; charset=utf-8");
  assert.ok(r.text.includes("Your enquiry has reached Rainscope"));
  assert.equal(r.calls.length, 0);
});

test("a plain post of the rental quote request is refused and sends nothing", async () => {
  const r = await send(plainPost({
    form_name: "rental_quote_request",
    name: "Ren Tal",
    email: "ren@example.com",
    pickup_date: "2027-02-01",
    dropoff_date: "2027-02-03",
    gear_and_notes: "Two cameras",
  }));
  assert.equal(r.status, 403);
  assert.equal(r.type, "text/html; charset=utf-8");
  assert.equal(r.calls.length, 0);
});

test("a foreign Origin is refused with an HTML page and sends nothing", async () => {
  const r = await send(plainPost(plainFields(FILMWORKS), { headers: { Origin: "https://evil.example" } }));
  assert.equal(r.status, 403);
  assert.equal(r.type, "text/html; charset=utf-8");
  assert.equal(r.calls.length, 0);
});

test("an allowed Origin is accepted", async () => {
  const r = await send(plainPost(plainFields(FILMWORKS), { headers: { Origin: "https://www.rainscope.ca" } }));
  assert.equal(r.status, 200);
});

test("when every route fails the plain post gets a 500 HTML page with a link back and the contact details", async () => {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    return new Response("no", { status: 500 });
  };
  let r;
  try {
    const res = await contact.onRequestPost({ request: plainPost(plainFields(FILMWORKS)), env: ENV });
    r = { status: res.status, type: res.headers.get("Content-Type"), text: await res.text() };
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal(r.status, 500);
  assert.equal(r.type, "text/html; charset=utf-8");
  assert.ok(r.text.includes("did not go through"));
  assert.ok(r.text.includes("(604) 566-8855"));
  assert.ok(r.text.includes("info@rainscope.ca"));
  assert.ok(r.text.includes('href="/filmworks/"'));
});

// ------------------------------------------------------------ pages

test("the HTML pages are noindex, black, in a sans serif, with the phone and email", async () => {
  const r = await send(plainPost(plainFields(FILMWORKS), { headers: { Origin: "https://evil.example" } }));
  assert.ok(r.text.includes('<meta name="robots" content="noindex">'));
  assert.ok(r.text.includes("background: #000"));
  assert.ok(r.text.includes("Outfit"));
  assert.ok(r.text.includes("tel:+16045668855"));
  assert.ok(r.text.includes("mailto:info@rainscope.ca"));
});

test("typed values are never echoed into the HTML, on the error or the success page", async () => {
  const typed = "Zq-<b>typed</b>-Zq";
  const bad = await send(plainPost({ ...plainFields(FILMWORKS), name: typed, email: "Zq-mail-Zq" }));
  assert.equal(bad.status, 400);
  assert.equal(bad.text.includes("Zq-"), false);
  assert.equal(bad.text.includes("<b>"), false);

  const good = await send(plainPost({ ...plainFields(FILMWORKS), name: typed, website: "spam" }));
  assert.equal(good.status, 200);
  assert.equal(good.text.includes("Zq-"), false);

  const fail = await (async () => {
    globalThis.fetch = async () => new Response("no", { status: 500 });
    try {
      const res = await contact.onRequestPost({ request: plainPost({ ...plainFields(FILMWORKS), name: typed }), env: ENV });
      return await res.text();
    } finally {
      globalThis.fetch = realFetch;
    }
  })();
  assert.equal(fail.includes("Zq-"), false);
});

test("a Referer with characters that need escaping cannot break out of the back link", async () => {
  const r = await send(plainPost({ ...plainFields(FILMWORKS), email: "nope" }, { headers: { Referer: 'https://rainscope.ca/filmworks/"><script>x</script>' } }));
  assert.equal(r.status, 400);
  assert.equal(r.text.includes("<script>x"), false);
});

// ------------------------------------------------------------ JSON path unchanged

test("a JSON post still answers JSON, with the same status and body as before", async () => {
  const r = await send(new Request("https://rainscope.ca/api/contact", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...jsonFor(FILMWORKS), name: "" }),
  }));
  assert.equal(r.status, 400);
  assert.equal(r.type, "application/json");
  assert.deepEqual(r.json, { ok: false, error: "Missing name" });
  assert.equal(r.calls.length, 0);
});

test("a JSON post with a bad email keeps its old answer", async () => {
  const r = await send(new Request("https://rainscope.ca/api/contact", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...jsonFor(FILMWORKS), email: "x" }),
  }));
  assert.equal(r.status, 400);
  assert.deepEqual(r.json, { ok: false, error: "Invalid email" });
});

test("a JSON post with a filled honeypot still answers { ok: true } and sends nothing", async () => {
  const r = await send(new Request("https://rainscope.ca/api/contact", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...jsonFor(FILMWORKS), website: "spam" }),
  }));
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { ok: true });
  assert.equal(r.calls.length, 0);
});

// ------------------------------------------------------------ label maps match

// The label maps as written in each file, read from the source text and evaluated.
function mapFrom(file, name) {
  const text = src(file);
  const m = text.match(new RegExp(`${name} = (\\{[\\s\\S]*?\\n\\s*\\});`));
  assert.ok(m, `${name} in ${file}`);
  // JSON round trip: the object comes from another realm, and strict deepEqual checks prototypes.
  return JSON.parse(JSON.stringify(vm.runInNewContext(`(${m[1]})`)));
}

test("the label maps in js/google-forms.js and functions/api/contact.js are identical", () => {
  // Client-side map, read from the source. Inside the IIFE it is a const with the same shape.
  const clientText = src("js/google-forms.js");
  const clientProject = mapFrom("js/google-forms.js", "const PROJECT_TYPE_LABELS");
  const clientLive = mapFrom("js/google-forms.js", "const LIVE_SCOPE_LABELS");
  const serverProject = mapFrom("functions/api/contact.js", "const PROJECT_TYPE_LABELS");
  const serverLive = mapFrom("functions/api/contact.js", "const LIVE_SCOPE_LABELS");
  assert.ok(clientText.includes("PROJECT_TYPE_LABELS"));
  assert.deepEqual(serverProject, clientProject);
  assert.deepEqual(serverLive, clientLive);
  assert.equal(Object.keys(serverProject).length, 7);
  assert.equal(Object.keys(serverLive).length, 3);
});

test("the client's buildPayload gives the same labels the plain path gives for every option", async () => {
  for (const key of Object.keys(mapFrom("js/google-forms.js", "const PROJECT_TYPE_LABELS"))) {
    const p = jsonPayload({ ...FILMWORKS, type: key });
    const r = await send(plainPost(plainFields({ ...FILMWORKS, type: key })));
    assert.equal(r.sheet.init.body.get("project_type"), p.project_type, key);
  }
  for (const key of Object.keys(mapFrom("js/google-forms.js", "const LIVE_SCOPE_LABELS"))) {
    const p = jsonPayload({ ...LIVE, scope: key });
    const r = await send(plainPost(plainFields({ ...LIVE, scope: key })));
    assert.equal(r.sheet.init.body.get("project_details").includes(`Event size: ${p.event_size}`), true, key);
  }
});
