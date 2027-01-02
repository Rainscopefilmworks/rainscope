// Tests for the first-page and source tracking: js/visit.js, js/google-forms.js,
// js/rentals-quote.js (visit on the booking), functions/api/contact.js and lib/email.js.
// Browser scripts run in node:vm with fake window, storage and document. The Pages Function
// runs with a stubbed globalThis.fetch, so nothing reaches Resend, the leads sheet or Discord.
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const MIN = 60 * 1000;
const T0 = Date.UTC(2027, 0, 1, 12, 0, 0);
const VISIT_KEY = "rs_visit_v1";

function makeClock() {
  const clock = { now: T0 };
  clock.Date = class extends Date {
    static now() { return clock.now; }
    constructor(...args) { if (args.length === 0) super(clock.now); else super(...args); }
  };
  return clock;
}

function makeStorage({ readThrows = false, writeThrows = false, writeIgnored = false } = {}) {
  const map = new Map();
  return {
    map,
    getItem(k) { if (readThrows) throw new Error("SecurityError"); return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { if (writeThrows) throw new Error("QuotaExceededError"); if (!writeIgnored) map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
  };
}

// One browser tab: a window with a location, listeners and storage, and a document with a referrer.
function makeTab({ storage = makeStorage(), pathname = "/live/sound/", search = "", hash = "", hostname = "rainscope.ca", referrer = "", storageAccessThrows = false } = {}) {
  const listeners = {};
  const win = {
    location: { pathname, search, hash, hostname },
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    fire(type, ev) { for (const fn of listeners[type] || []) fn(ev); },
    scrollTo() {},
  };
  if (storageAccessThrows) {
    Object.defineProperty(win, "localStorage", { get() { throw new Error("SecurityError: storage disabled"); } });
  } else {
    win.localStorage = storage;
  }
  return { win, doc: { referrer, addEventListener() {} }, storage };
}

// Runs js/visit.js in its own vm context against this tab, as a page load (or a pageshow) would.
function loadVisit(tab, clock) {
  const ctx = vm.createContext({ window: tab.win, document: tab.doc, Date: clock.Date, URL, URLSearchParams, console });
  vm.runInContext(src("js/visit.js"), ctx, { filename: "js/visit.js" });
  return tab.win.RSVisit;
}

// A tab that has loaded the visit script once.
function openTab(clock, opts) {
  const tab = makeTab(opts);
  tab.win.RSVisit = null;
  const RSVisit = loadVisit(tab, clock);
  return { ...tab, RSVisit, get: () => RSVisit.get() };
}

const stored = (storage) => JSON.parse(storage.map.get(VISIT_KEY));
// Objects made inside a vm context have another realm's prototype; copy them before deepEqual.
const plain = (o) => JSON.parse(JSON.stringify(o));

// ---------------------------------------------------------------- js/visit.js

test("came_from: utm_source with utm_medium is 'source / medium'", () => {
  const clock = makeClock();
  const t = openTab(clock, { search: "?utm_source=google&utm_medium=cpc", referrer: "https://www.bing.com/" });
  assert.equal(t.get().came_from, "google / cpc");
});

test("came_from: utm_source alone is used as it is", () => {
  const clock = makeClock();
  const t = openTab(clock, { search: "?utm_source=newsletter" });
  assert.equal(t.get().came_from, "newsletter");
});

test("came_from: utm values are trimmed", () => {
  const clock = makeClock();
  const t = openTab(clock, { search: "?utm_source=%20%20google%20&utm_medium=%20" });
  assert.equal(t.get().came_from, "google");
});

test("came_from: a blank utm_source falls through to the referrer rules", () => {
  const clock = makeClock();
  const t = openTab(clock, { search: "?utm_source=%20%20", referrer: "https://www.bing.com/" });
  assert.equal(t.get().came_from, "bing.com");
});

test("came_from: utm_medium without utm_source is not a campaign, so the referrer rules apply", () => {
  const clock = makeClock();
  const t = openTab(clock, { search: "?utm_medium=cpc" });
  assert.equal(t.get().came_from, "direct");
});

test("came_from: a utm_source with characters outside the allowed set is stored as unknown", () => {
  const clock = makeClock();
  const t = openTab(clock, { search: "?utm_source=news_letter", referrer: "https://google.com/" });
  assert.equal(t.get().came_from, "unknown");
});

test("came_from: no referrer and no utm is direct", () => {
  const clock = makeClock();
  assert.equal(openTab(clock, { referrer: "" }).get().came_from, "direct");
});

test("came_from: a referrer on rainscope.ca or www.rainscope.ca is unknown", () => {
  const clock = makeClock();
  assert.equal(openTab(clock, { referrer: "https://rainscope.ca/rentals/" }).get().came_from, "unknown");
  assert.equal(openTab(clock, { referrer: "https://www.rainscope.ca/filmworks/" }).get().came_from, "unknown");
});

test("came_from: a referrer on this page's own host is unknown", () => {
  const clock = makeClock();
  const t = openTab(clock, { hostname: "staging.example.test", referrer: "https://staging.example.test/x" });
  assert.equal(t.get().came_from, "unknown");
});

test("came_from: the referrer host is lowercased and loses a leading www.", () => {
  const clock = makeClock();
  assert.equal(openTab(clock, { referrer: "https://WWW.Google.com/search?q=camera" }).get().came_from, "google.com");
  assert.equal(openTab(clock, { referrer: "https://m.facebook.com/" }).get().came_from, "m.facebook.com");
});

test("came_from: an unparsable referrer is unknown", () => {
  const clock = makeClock();
  assert.equal(openTab(clock, { referrer: "not a url" }).get().came_from, "unknown");
});

test("came_from: a value over 60 characters is stored as unknown", () => {
  const clock = makeClock();
  const long = "a".repeat(61);
  assert.equal(openTab(clock, { search: `?utm_source=${long}` }).get().came_from, "unknown");
  const ok = "a".repeat(60);
  assert.equal(openTab(clock, { search: `?utm_source=${ok}` }).get().came_from, ok);
});

test("came_from: a value with angle brackets is stored as unknown, never as markup", () => {
  const clock = makeClock();
  assert.equal(openTab(clock, { search: "?utm_source=%3Cscript%3E" }).get().came_from, "unknown");
});

test("query and hash are never stored: landing_page is the path only", () => {
  const clock = makeClock();
  const t = openTab(clock, { pathname: "/live/sound/", search: "?token=SECRET123&utm_source=news", hash: "#SECRET456" });
  assert.equal(t.get().landing_page, "/live/sound/");
  assert.equal(t.get().came_from, "news");
  const raw = t.storage.map.get(VISIT_KEY);
  assert.ok(!raw.includes("SECRET123"), "query value stored");
  assert.ok(!raw.includes("SECRET456"), "hash stored");
  assert.ok(!raw.includes("?") && !raw.includes("#"), "query or hash characters stored");
});

test("a stored live record with bad values is re-checked and re-stored as unknown", () => {
  const clock = makeClock();
  const storage = makeStorage();
  storage.map.set(VISIT_KEY, JSON.stringify({ landing_page: "/x?y", came_from: "<script>", seen: T0 }));
  const t = openTab(clock, { storage, pathname: "/b/", referrer: "" });
  assert.equal(t.get().landing_page, "unknown");
  assert.equal(t.get().came_from, "unknown");
  assert.deepEqual(stored(storage), { landing_page: "unknown", came_from: "unknown", seen: T0 });
});

test("stored record holds exactly landing_page, came_from and seen", () => {
  const clock = makeClock();
  const t = openTab(clock, { pathname: "/filmworks/", referrer: "https://google.com/" });
  assert.deepEqual(Object.keys(stored(t.storage)).sort(), ["came_from", "landing_page", "seen"]);
  assert.deepEqual(stored(t.storage), { landing_page: "/filmworks/", came_from: "google.com", seen: T0 });
});

test("a landing page that fails the server rules is stored as unknown", () => {
  const clock = makeClock();
  const t = openTab(clock, { pathname: "/" + "p".repeat(149) });
  assert.equal(t.get().landing_page, "/" + "p".repeat(149), "150 characters in total is allowed");
  const t2 = openTab(clock, { pathname: "/" + "p".repeat(150) });
  assert.equal(t2.get().landing_page, "unknown");
});

test("29 minutes after the last page view the visit is kept, and seen is refreshed", () => {
  const clock = makeClock();
  const storage = makeStorage();
  openTab(clock, { storage, pathname: "/a/", referrer: "https://google.com/" });
  clock.now = T0 + 29 * MIN;
  const t = openTab(clock, { storage, pathname: "/b/", referrer: "" });
  assert.equal(t.get().landing_page, "/a/");
  assert.equal(t.get().came_from, "google.com");
  assert.equal(stored(storage).seen, T0 + 29 * MIN);
});

test("exactly 30 minutes after the last page view the visit is kept", () => {
  const clock = makeClock();
  const storage = makeStorage();
  openTab(clock, { storage, pathname: "/a/", referrer: "https://google.com/" });
  clock.now = T0 + 30 * MIN;
  assert.equal(openTab(clock, { storage, pathname: "/b/", referrer: "" }).get().landing_page, "/a/");
});

test("31 minutes after the last page view a new visit starts", () => {
  const clock = makeClock();
  const storage = makeStorage();
  openTab(clock, { storage, pathname: "/a/", referrer: "https://google.com/" });
  clock.now = T0 + 31 * MIN;
  const t = openTab(clock, { storage, pathname: "/b/", referrer: "" });
  assert.equal(t.get().landing_page, "/b/");
  assert.equal(t.get().came_from, "direct");
  assert.equal(stored(storage).landing_page, "/b/");
});

test("a record with a seen time in the future is not valid, so a new visit starts", () => {
  const clock = makeClock();
  const storage = makeStorage();
  storage.map.set(VISIT_KEY, JSON.stringify({ landing_page: "/a/", came_from: "google.com", seen: T0 + 5 * MIN }));
  assert.equal(openTab(clock, { storage, pathname: "/b/", referrer: "" }).get().landing_page, "/b/");
});

test("a malformed record starts a new visit", () => {
  const clock = makeClock();
  const bad = [
    "not json",
    JSON.stringify([1, 2]),
    JSON.stringify({ landing_page: 5, came_from: "x", seen: T0 }),
    JSON.stringify({ landing_page: "/a/", came_from: null, seen: T0 }),
    JSON.stringify({ landing_page: "/a/", came_from: "x", seen: "yesterday" }),
  ];
  for (const raw of bad) {
    const storage = makeStorage();
    storage.map.set(VISIT_KEY, raw);
    assert.equal(openTab(clock, { storage, pathname: "/b/", referrer: "" }).get().landing_page, "/b/", raw);
  }
});

test("a second tab within 30 minutes keeps the first tab's visit", () => {
  const clock = makeClock();
  const storage = makeStorage();
  const first = openTab(clock, { storage, pathname: "/a/", referrer: "https://google.com/" });
  clock.now = T0 + 5 * MIN;
  const second = openTab(clock, { storage, pathname: "/b/", referrer: "https://www.bing.com/" });
  assert.equal(second.get().landing_page, "/a/");
  assert.equal(second.get().came_from, "google.com");
  assert.equal(first.get().landing_page, "/a/");
  assert.equal(stored(storage).seen, T0 + 5 * MIN);
});

test("a slow form keeps its visit in memory after 30 minutes on one page", () => {
  const clock = makeClock();
  const storage = makeStorage();
  const t = openTab(clock, { storage, pathname: "/filmworks/", referrer: "https://google.com/" });
  clock.now = T0 + 45 * MIN;
  assert.deepEqual(plain(t.get()), { page: "/filmworks/", landing_page: "/filmworks/", came_from: "google.com" });
});

test("pageshow with persisted starts a visit again, and without persisted changes nothing", () => {
  const clock = makeClock();
  const storage = makeStorage();
  const t = openTab(clock, { storage, pathname: "/a/", referrer: "https://google.com/" });
  clock.now = T0 + 31 * MIN;
  t.win.location.pathname = "/b/";
  t.win.fire("pageshow", { persisted: false });
  assert.equal(t.get().landing_page, "/a/");
  t.win.fire("pageshow", { persisted: true });
  assert.equal(t.get().landing_page, "/b/");
  assert.equal(t.get().came_from, "google.com", "the referrer of this tab is unchanged");
});

test("RSVisit.get reports the current page path", () => {
  const clock = makeClock();
  const t = openTab(clock, { pathname: "/rentals/quote/" });
  t.win.location.pathname = "/rentals/quote/";
  assert.equal(t.get().page, "/rentals/quote/");
});

test("storage that throws on read gives unknown for both fields, and nothing throws", () => {
  const clock = makeClock();
  const t = openTab(clock, { storage: makeStorage({ readThrows: true }), referrer: "https://google.com/" });
  assert.deepEqual(plain(t.get()), { page: "/live/sound/", landing_page: "unknown", came_from: "unknown" });
});

test("storage that throws on write gives unknown for both fields", () => {
  const clock = makeClock();
  const t = openTab(clock, { storage: makeStorage({ writeThrows: true }), referrer: "https://google.com/" });
  assert.equal(t.get().landing_page, "unknown");
  assert.equal(t.get().came_from, "unknown");
});

test("a write that does not read back gives unknown for both fields", () => {
  const clock = makeClock();
  const t = openTab(clock, { storage: makeStorage({ writeIgnored: true }), referrer: "https://google.com/" });
  assert.equal(t.get().landing_page, "unknown");
  assert.equal(t.get().came_from, "unknown");
});

test("localStorage that cannot be reached at all gives unknown, and nothing throws", () => {
  const clock = makeClock();
  const t = openTab(clock, { storageAccessThrows: true, referrer: "https://google.com/" });
  assert.equal(t.get().landing_page, "unknown");
  assert.equal(t.get().came_from, "unknown");
});

test("RSVisit.get never throws, even when location cannot be read", () => {
  const clock = makeClock();
  const t = openTab(clock, {});
  Object.defineProperty(t.win, "location", { get() { throw new Error("boom"); } });
  assert.doesNotThrow(() => t.get());
});

test("the script does not depend on the PostHog key", () => {
  const clock = makeClock();
  const t = openTab(clock, { referrer: "https://google.com/" });
  assert.equal(typeof t.win.posthog, "undefined");
  assert.equal(t.get().came_from, "google.com");
});

// ------------------------------------------------------------ page includes

test("visit.js is loaded outside the PostHog include in the site head and on /links/", () => {
  const head = src("_includes/seo-head.njk");
  const tag = '<script src="/js/visit.js?v={{ buildVersion }}" defer></script>';
  assert.equal(head.split(tag).length, 2, "seo-head must load visit.js exactly once");
  assert.ok(head.indexOf(tag) > head.indexOf('{% include "posthog.njk" %}'), "visit.js must come after posthog include");
  assert.ok(!src("_includes/posthog.njk").includes("visit.js"), "visit.js must not be in the PostHog include");
  const links = src("links/index.html");
  assert.equal(links.split(tag).length, 2, "links page must load visit.js exactly once");
  assert.ok(links.indexOf(tag) > links.indexOf('{% include "posthog.njk" %}'), "links: visit.js must come after posthog include");
});

// ------------------------------------------------------- js/google-forms.js

function loadForms(win) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return win.__response;
  };
  win.__response = { ok: true, status: 200, json: async () => ({ ok: true }) };
  const ctx = vm.createContext({ window: win, fetch, JSON, Promise, Error, console });
  vm.runInContext(src("js/google-forms.js"), ctx, { filename: "js/google-forms.js" });
  return { GF: win.GoogleForms, calls, win };
}

function plannerForm(values = {}) {
  const v = { name: " Ann ", email: "ann@example.com", website: "", type: "commercial", details: "Secret shoot details", ...values };
  const elements = {};
  for (const [k, val] of Object.entries(v)) elements[k] = { value: val };
  return { id: "project-planner-form", elements };
}

test("buildPayload adds landing_page and came_from and keeps source as the path", () => {
  const clock = makeClock();
  const t = openTab(clock, { pathname: "/filmworks/", referrer: "https://google.com/" });
  const { GF } = loadForms(t.win);
  const p = GF.buildPayload(plannerForm());
  assert.equal(p.source, "/filmworks/");
  assert.equal(p.landing_page, "/filmworks/");
  assert.equal(p.came_from, "google.com");
  assert.equal(p.form_name, "filmworks_project_planner");
});

test("buildPayload sends unknown when window.RSVisit is missing or throws", () => {
  const win = { location: { pathname: "/filmworks/" } };
  const { GF } = loadForms(win);
  let p = GF.buildPayload(plannerForm());
  assert.equal(p.landing_page, "unknown");
  assert.equal(p.came_from, "unknown");
  win.RSVisit = { get() { throw new Error("boom"); } };
  p = GF.buildPayload(plannerForm());
  assert.equal(p.landing_page, "unknown");
  assert.equal(p.came_from, "unknown");
});

test("a successful enquiry sends one enquiry sent event with only form, page, landing_page and came_from", async () => {
  const clock = makeClock();
  const t = openTab(clock, { pathname: "/filmworks/", referrer: "https://google.com/" });
  const events = [];
  t.win.posthog = { capture: (name, props) => events.push({ name, props }) };
  const { GF, calls } = loadForms(t.win);
  await GF.submitToGoogleForm(plannerForm());
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "/api/contact");
  assert.equal(events.length, 1);
  assert.equal(events[0].name, "enquiry sent");
  assert.deepEqual(plain(events[0].props), {
    form: "filmworks_project_planner",
    page: "/filmworks/",
    landing_page: "/filmworks/",
    came_from: "google.com",
  });
  const text = JSON.stringify(events[0]);
  assert.ok(!text.includes("Ann") && !text.includes("ann@example.com") && !text.includes("Secret shoot"), "personal details in event");
});

test("the payload sent is the one built once, with the visit fields", async () => {
  const clock = makeClock();
  const t = openTab(clock, { pathname: "/live/sound/", referrer: "https://google.com/" });
  const { GF, calls } = loadForms(t.win);
  const form = { id: "live-consultation-form", elements: { name: { value: "Ann" }, email: { value: "ann@example.com" }, website: { value: "" }, event_date: { value: "2027-03-01" }, scope: { value: "medium" } } };
  await GF.submitToGoogleForm(form);
  assert.equal(calls[0].body.form_name, "live_event_inquiry");
  assert.equal(calls[0].body.landing_page, "/live/sound/");
  assert.equal(calls[0].body.came_from, "google.com");
  assert.equal(calls[0].body.source, "/live/sound/");
});

test("no enquiry sent event when the server does not confirm", async () => {
  const clock = makeClock();
  for (const resp of [
    { ok: false, status: 500, json: async () => ({ ok: false }) },
    { ok: true, status: 200, json: async () => ({ ok: false }) },
  ]) {
    const t = openTab(clock, { pathname: "/filmworks/", referrer: "https://google.com/" });
    const events = [];
    t.win.posthog = { capture: (name, props) => events.push({ name, props }) };
    const { GF, win } = loadForms(t.win);
    win.__response = resp;
    await assert.rejects(GF.submitToGoogleForm(plannerForm()));
    assert.equal(events.length, 0);
  }
});

test("no enquiry sent event on a network error, and the form error still shows", async () => {
  const clock = makeClock();
  const t = openTab(clock, { pathname: "/filmworks/", referrer: "https://google.com/" });
  const events = [];
  t.win.posthog = { capture: (name, props) => events.push({ name, props }) };
  const ctx = vm.createContext({ window: t.win, fetch: async () => { throw new TypeError("offline"); }, JSON, Promise, Error, console });
  vm.runInContext(src("js/google-forms.js"), ctx, { filename: "js/google-forms.js" });
  await assert.rejects(t.win.GoogleForms.submitToGoogleForm(plannerForm()), /Network error/);
  assert.equal(events.length, 0);
});

test("honeypot filled: no enquiry sent event", async () => {
  const clock = makeClock();
  const t = openTab(clock, { pathname: "/filmworks/", referrer: "https://google.com/" });
  const events = [];
  t.win.posthog = { capture: (name, props) => events.push({ name, props }) };
  const { GF } = loadForms(t.win);
  await GF.submitToGoogleForm(plannerForm({ website: "http://spam.example" }));
  assert.equal(events.length, 0);
});

test("the form still succeeds when PostHog is missing or its capture throws", async () => {
  const clock = makeClock();
  const t = openTab(clock, { pathname: "/filmworks/", referrer: "https://google.com/" });
  const { GF } = loadForms(t.win);
  await assert.doesNotReject(GF.submitToGoogleForm(plannerForm()));
  t.win.posthog = { capture() { throw new Error("posthog down"); } };
  await assert.doesNotReject(GF.submitToGoogleForm(plannerForm()));
});

// ------------------------------------------------------ js/rentals-quote.js

// Runs the quote page's script with a fake page and the booking submit, and returns what was posted.
function loadQuotePage(win, clock, { referrerSessionFields = true } = {}) {
  const sessionStorage = makeStorage();
  if (referrerSessionFields) {
    sessionStorage.setItem("rs_form_v2", JSON.stringify({ name: "Ann", email: "ann@example.com", phone: "604-555-0199", company: "", notes: "", terms: true }));
  }
  const listeners = {};
  const element = () => ({
    innerHTML: "", value: "", textContent: "", isConnected: true, style: {}, dataset: {}, id: "",
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener() {}, removeEventListener() {}, setAttribute() {}, removeAttribute() {}, hasAttribute() { return false; },
    getAttribute() { return null; }, focus() {}, querySelector() { return null; }, querySelectorAll() { return []; },
    closest() { return null; }, contains() { return false; }, appendChild() {}, insertAdjacentHTML() {},
  });
  const document = {
    referrer: win.__referrer || "",
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    getElementById() { return element(); },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    createElement() { return element(); },
  };
  const RS = new Proxy({
    dates: () => ({ from: "2027-02-01", to: "2027-02-03" }),
    lines: () => [{ slug: "sony-fx6", qty: 1 }],
    esc: (s) => String(s),
    fmtDate: (s) => String(s),
    getJSON: () => new Promise(() => {}),
  }, { get(target, key) { return key in target ? target[key] : () => ""; } });
  win.RS = RS;
  win.scrollTo = () => {};
  const posts = [];
  const fetch = async (url, init) => {
    const u = String(url);
    if (init && init.method === "POST") posts.push({ url: u, body: JSON.parse(init.body) });
    const body = u.includes("/booking/order")
      ? { ok: false, errors: [{ field: "form", message: "try again" }] }
      : u.includes("/booking/quote")
      ? { ok: false, errors: [{ field: "form", message: "quote unavailable" }] }
      : { signedIn: false };
    return { ok: true, status: 200, json: async () => body };
  };
  const ctx = vm.createContext({
    window: win, document, location: win.location, sessionStorage, fetch,
    crypto: globalThis.crypto, history: { replaceState() {}, pushState() {} }, Date: clock.Date, console,
  });
  vm.runInContext(src("js/rentals-quote.js"), ctx, { filename: "js/rentals-quote.js" });
  const press = async () => {
    for (const fn of listeners.submit || []) fn({ target: { id: "rs-q-form" }, preventDefault() {} });
    await new Promise((r) => setTimeout(r, 5));
  };
  return { posts, press, sessionStorage };
}

test("booking: body.visit holds page, landing_page and came_from, and the order key ignores the visit", async () => {
  const clock = makeClock();
  const t = openTab(clock, { pathname: "/rentals/quote/", referrer: "https://google.com/" });
  const page = loadQuotePage(t.win, clock);
  await page.press();
  const first = page.posts.find((p) => p.url.includes("/booking/order")).body;
  assert.deepEqual(first.visit, { page: "/rentals/quote/", landing_page: "/rentals/quote/", came_from: "google.com" });
  assert.match(first.key, /^web-[0-9a-f]{32}$/);

  // The visit changes (31 minutes later, a new page): the retry must keep the same key.
  clock.now = T0 + 31 * MIN;
  t.win.location.pathname = "/rentals/";
  loadVisit(t, clock);
  await page.press();
  const orders = page.posts.filter((p) => p.url.includes("/booking/order"));
  assert.equal(orders.length, 2);
  assert.equal(orders[1].body.key, first.key, "retry changed the order key");
  assert.deepEqual(orders[1].body.visit, { page: "/rentals/", landing_page: "/rentals/", came_from: "google.com" });

  const saved = JSON.parse(page.sessionStorage.getItem("rs_order_key_v2"));
  assert.ok(!saved.sig.includes("visit") && !saved.sig.includes("landing_page") && !saved.sig.includes("came_from"), "visit is in the signature");
});

test("booking: visit falls back to unknown when window.RSVisit is missing", async () => {
  const clock = makeClock();
  const win = { location: { pathname: "/rentals/quote/", search: "", hash: "", hostname: "rainscope.ca" } };
  const page = loadQuotePage(win, clock);
  await page.press();
  const body = page.posts.find((p) => p.url.includes("/booking/order")).body;
  assert.deepEqual(body.visit, { page: "unknown", landing_page: "unknown", came_from: "unknown" });
});

// ------------------------------------------------------- functions/api/contact.js

const contact = await import(pathToFileURL(path.join(ROOT, "functions/api/contact.js")).href);
const email = await import(pathToFileURL(path.join(ROOT, "lib/email.js")).href);

const realFetch = globalThis.fetch;

// Every outbound call goes through this stub. Anything other than Resend or the test sheet fails the test.
async function submit(payload, { resendOk = true, sheetOk = true } = {}) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    calls.push({ url: u, init });
    if (u.startsWith("https://api.resend.com/emails")) {
      return resendOk ? new Response(JSON.stringify({ id: "e1" }), { status: 200, headers: { "content-type": "application/json" } }) : new Response("no", { status: 500 });
    }
    if (u.startsWith("https://apps.example.test/")) {
      return sheetOk ? new Response("ok", { status: 200 }) : new Response("<title>Error</title>", { status: 500 });
    }
    throw new Error("unexpected network call in test: " + u);
  };
  try {
    const request = new Request("https://rainscope.ca/api/contact", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: typeof payload === "string" ? payload : JSON.stringify(payload),
    });
    const res = await contact.onRequestPost({ request, env: { RESEND_API_KEY: "test-key", APPS_SCRIPT_URL: "https://apps.example.test/exec" } });
    const body = await res.json();
    const resend = calls.find((c) => c.url.startsWith("https://api.resend.com"));
    const sheet = calls.find((c) => c.url.startsWith("https://apps.example.test"));
    return {
      status: res.status,
      body,
      calls,
      mail: resend ? JSON.parse(resend.init.body) : null,
      sheet: sheet ? sheet.init.body : null,
    };
  } finally {
    globalThis.fetch = realFetch;
  }
}

const planner = (extra = {}) => ({
  form_name: "filmworks_project_planner",
  name: "Ann",
  email: "ann@example.com",
  website: "",
  source: "/filmworks/",
  project_type: "Narrative Film / Cinematic Collaboration",
  project_details: "Shoot in March",
  landing_page: "/live/sound/",
  came_from: "google.com",
  ...extra,
});

test("server: landing_page and came_from reach the sheet source and the email", async () => {
  const r = await submit(planner());
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.equal(r.sheet.get("source"), "/filmworks/ | first page /live/sound/ | from google.com");
  assert.equal(r.mail.text.includes("First page: /live/sound/. Came from: google.com."), true);
});

test("server: old sheet fields are unchanged", async () => {
  const r = await submit(planner());
  assert.equal(r.sheet.get("form_name"), "filmworks_project_planner");
  assert.equal(r.sheet.get("name"), "Ann");
  assert.equal(r.sheet.get("email"), "ann@example.com");
  assert.equal(r.sheet.get("project_details"), "Shoot in March");
  assert.equal(r.sheet.get("project_type"), "Narrative Film / Cinematic Collaboration");
  assert.deepEqual(r.sheet.getAll("services[]"), ["Narrative Film / Cinematic Collaboration"]);
  assert.ok(r.sheet.get("submitted_at"));
});

test("server: came_from rule table", async () => {
  const good = ["google.com", "google / cpc", "direct", "a-b.c", "x", "a".repeat(60)];
  for (const v of good) {
    const r = await submit(planner({ came_from: v }));
    assert.ok(r.sheet.get("source").endsWith(`| from ${v}`), `valid came_from rejected: ${v}`);
  }
  const bad = ["", "   ", "a_b", "a,b", "a".repeat(61), "<script>", "google?x", "tab\tname", "é", "a/b#c"];
  for (const v of bad) {
    const r = await submit(planner({ came_from: v }));
    assert.ok(r.sheet.get("source").endsWith("| from unknown"), `bad came_from accepted: ${JSON.stringify(v)}`);
    assert.equal(r.body.ok, true, "came_from must never refuse the enquiry");
  }
});

test("server: came_from <script> is stored as unknown in the email as well", async () => {
  const r = await submit(planner({ came_from: "<script>alert(1)</script>" }));
  assert.equal(r.body.ok, true);
  assert.ok(!r.mail.html.includes("<script>alert(1)"), "raw script in html");
  assert.ok(r.mail.text.includes("Came from: unknown."));
});

test("server: landing_page rules, and a bad value still delivers as unknown", async () => {
  const cases = [
    ["/" + "p".repeat(149), "/" + "p".repeat(149)],
    ["/" + "p".repeat(150), "unknown"],
    ["/" + "p".repeat(200), "unknown"],
    ["/live?x=1", "unknown"],
    ["/live#x", "unknown"],
    ["live/", "unknown"],
    ["/a\u0007b", "unknown"],
    ["", "unknown"],
    [undefined, "unknown"],
    [5, "unknown"],
    [["/live/"], "unknown"],
    [null, "unknown"],
  ];
  for (const [value, expect] of cases) {
    const p = planner();
    if (value === undefined) delete p.landing_page; else p.landing_page = value;
    const r = await submit(p);
    assert.equal(r.status, 200, `status for ${JSON.stringify(value)}`);
    assert.equal(r.body.ok, true, `ok for ${JSON.stringify(value)}`);
    assert.ok(r.sheet.get("source").includes(` | first page ${expect} | from `), `landing ${JSON.stringify(value)}: ${r.sheet.get("source")}`);
  }
});

test("server: missing or wrong-type came_from is unknown and the enquiry still sends", async () => {
  for (const value of [undefined, 42, { a: 1 }, null, true]) {
    const p = planner();
    if (value === undefined) delete p.came_from; else p.came_from = value;
    const r = await submit(p);
    assert.equal(r.body.ok, true);
    assert.equal(r.mail.text.includes("Came from: unknown."), true);
  }
});

test("server: missing visit fields do not stop delivery", async () => {
  const p = planner();
  delete p.landing_page;
  delete p.came_from;
  const r = await submit(p);
  assert.equal(r.body.ok, true);
  assert.ok(r.sheet.get("source").endsWith("| first page unknown | from unknown"));
  assert.ok(r.mail.text.includes("First page: unknown. Came from: unknown."));
});

test("server: origin text is at most 200 characters and keeps came_from whole", async () => {
  const came = "c".repeat(60);
  const source = "/" + "s".repeat(199);
  const landing = "/" + "l".repeat(149);
  const r = await submit(planner({ source, landing_page: landing, came_from: came }));
  const origin = r.sheet.get("source");
  assert.ok(origin.length <= 200, `length ${origin.length}`);
  assert.ok(origin.endsWith(` | from ${came}`), "came_from was shortened");
  assert.ok(origin.startsWith("/"));
});

test("server: a long landing page is shortened first and ends with an ellipsis", async () => {
  const came = "c".repeat(60);
  const landing = "/" + "l".repeat(149);
  const r = await submit(planner({ source: "/a/", landing_page: landing, came_from: came }));
  const origin = r.sheet.get("source");
  assert.ok(origin.length <= 200, `length ${origin.length}`);
  assert.ok(origin.startsWith("/a/ | first page /"), origin);
  assert.ok(origin.includes("… | from "), origin);
  assert.ok(origin.endsWith(` | from ${came}`));
});

test("server: a short landing page fits whole, with no ellipsis", async () => {
  const r = await submit(planner({ source: "/filmworks/", landing_page: "/live/sound/", came_from: "google.com" }));
  assert.equal(r.sheet.get("source"), "/filmworks/ | first page /live/sound/ | from google.com");
});

test("server: when the landing page cannot fit at all, the page is shortened and came_from stays whole", async () => {
  const came = "c".repeat(60);
  const source = "/" + "s".repeat(199);
  const r = await submit(planner({ source, landing_page: "/x", came_from: came }));
  const origin = r.sheet.get("source");
  assert.equal(origin.length, 200);
  assert.ok(origin.endsWith(` | first page … | from ${came}`), origin);
  assert.ok(origin.startsWith("/") && origin.includes("…"), origin);
});

test("server: the Discord source uses the same origin text", async () => {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    calls.push({ url: u, init });
    if (u.startsWith("https://api.resend.com")) return new Response("{}", { status: 200 });
    if (u.startsWith("https://apps.example.test")) return new Response("ok", { status: 200 });
    if (u.startsWith("https://discord.com/")) return new Response("{}", { status: 200 });
    throw new Error("unexpected " + u);
  };
  try {
    const request = new Request("https://rainscope.ca/api/contact", { method: "POST", body: JSON.stringify(planner()) });
    await contact.onRequestPost({ request, env: { RESEND_API_KEY: "k", APPS_SCRIPT_URL: "https://apps.example.test/exec", DISCORD_BOT_TOKEN: "t", DISCORD_CHANNEL_ID: "1" } });
  } finally {
    globalThis.fetch = realFetch;
  }
  const discord = JSON.parse(calls.find((c) => c.url.startsWith("https://discord.com")).init.body);
  assert.ok(discord.embeds[0].footer.text.includes("Source: /filmworks/ | first page /live/sound/ | from google.com"), discord.embeds[0].footer.text);
});

test("email: the visit line sits under the details and is in the text and the html", async () => {
  const r = await submit(planner({ source: "/filmworks/", landing_page: "/live/sound/", came_from: "google.com" }));
  assert.ok(r.mail.text.includes("First page: /live/sound/. Came from: google.com."));
  assert.ok(r.mail.html.includes("First page: /live/sound/. Came from: google.com."));
  assert.ok(r.mail.text.includes("Sent from /filmworks/"), "text 'Sent from' line removed");
  assert.ok(r.mail.html.includes("Sent from /filmworks/ on rainscope.ca"), "html 'Sent from' line removed");
  assert.ok(r.mail.text.indexOf("Project details: Shoot in March") < r.mail.text.indexOf("First page:"), "visit line is above the details");
  assert.ok(r.mail.text.indexOf("First page:") < r.mail.text.indexOf("Sent from"), "visit line is under the Sent from line");
});

test("email: visit values are HTML-escaped", async () => {
  const r = await submit(planner({ landing_page: "/a<b>&\"x", came_from: "google.com" }));
  assert.ok(r.mail.html.includes("First page: /a&lt;b&gt;&amp;&quot;x. Came from: google.com."), "not escaped in html");
  assert.ok(!r.mail.html.includes("/a<b>"), "raw markup in html");
});

test("email: the notification html passes the same escaping through lib/email.js", () => {
  const html = email.notificationEmail({
    formName: "live_event_inquiry", label: "Live event enquiry", rows: [["Name", "Ann"]], source: "/live/sound/", name: "Ann", email: "ann@example.com", landing: "/live/sound/", came: "google.com",
  });
  assert.ok(html.includes("First page: /live/sound/. Came from: google.com."));
});

test("server: one delivery route failing still delivers, with visit fields unchanged", async () => {
  const r = await submit(planner(), { sheetOk: false });
  assert.equal(r.body.ok, true);
  assert.ok(r.mail.text.includes("First page: /live/sound/. Came from: google.com."));
});

test("server: honeypot fills pretend success and send nothing", async () => {
  const r = await submit(planner({ website: "http://spam.example" }));
  assert.equal(r.body.ok, true);
  assert.equal(r.calls.length, 0);
});

test("server: a bad visit value never changes the status code", async () => {
  const r = await submit(planner({ landing_page: "/" + "x".repeat(200), came_from: "a".repeat(100) }));
  assert.equal(r.status, 200);
});

// --------------------------------------------------------------------- privacy

const privacy = src("privacy/index.html");

test("privacy: enquiry paragraph has the new last sentences", () => {
  assert.ok(privacy.includes("We use these details only to reply to you and to plan and quote your work. We also save the page you sent the form from, the first page you opened on that visit, and the website that brought you to us, such as Google. This shows us which pages and listings bring enquiries."));
  assert.ok(!privacy.includes("We use this only to reply to you and to plan and quote your work."));
});

test("privacy: rental paragraph has the visit sentence after 'your booking.'", () => {
  assert.ok(privacy.includes("your booking. We also save the first page you opened on that visit and the website that brought you to us, for the same reason."));
});

test("privacy: visit paragraph has the browser sentence and the identification wording", () => {
  assert.ok(privacy.includes("so repeat visits can be counted. We also keep the first page of your visit and the website that brought you here in your browser, so we can save them if you contact us or book."));
  assert.ok(privacy.includes("We do not use this to identify you, unless you sign in to your client account. Then it is linked to your email address. We do not use advertising trackers."));
  assert.ok(!privacy.includes("We do not use this to identify you by name, and we do not use advertising trackers."));
});

test("privacy: last updated date", () => {
  assert.ok(privacy.includes("<p>Last updated January 1, 2027</p>"));
});

// ----------------------------------------------------------- /api/contact edge

test("server: non-JSON and non-object bodies are still 400 (unchanged behaviour)", async () => {
  const r = await submit("not json");
  assert.equal(r.status, 400);
});
