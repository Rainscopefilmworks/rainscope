// Run: npm run worker:test   (no network: Square is faked)
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("./worker.js", import.meta.url), "utf8");
const worker = (await import("data:text/javascript," + encodeURIComponent(source))).default;

const SITE = "https://rainscope.ca";
const env = { SQUARE_TOKEN: "test", CORS_ORIGIN: SITE, LOCATION_ID: "LOC" };
let calls = [];
let cached = new Map();

globalThis.caches = { default: {
  match: async (r) => cached.get(r.url)?.clone(),
  put: async (r, res) => void cached.set(r.url, res),
} };
globalThis.fetch = async (url, init = {}) => {
  const path = new URL(url).pathname;
  const body = init.body ? JSON.parse(init.body) : null;
  calls.push({ path, body });
  const reply = {
    "/v2/customers/search": { customers: [{ id: "CUST", phone_number: "604-555-0100", address: { address_line_1: "1 Private St" } }] },
    "/v2/catalog/list": { objects: [{ type: "TAX", id: "PST1", tax_data: { name: "PST" } }, { type: "TAX", id: "GST1", tax_data: { name: "GST (5%)" } }] },
    "/v2/orders/calculate": { order: { total_money: { amount: 10050, currency: "CAD" } } },
    "/v2/orders": { order: { id: "ORDER" } },
    "/v2/invoices": { invoice: { id: "INV", version: 0, status: "DRAFT" } },
    "/v2/invoices/INV/publish": { invoice: { id: "INV", status: "UNPAID" } },
    "/v2/inventory/batch-retrieve-counts": { counts: [{ catalog_object_id: "V1", quantity: "5" }] },
    "/v2/payments": { payment: { id: "PAY", status: "COMPLETED" } },
  }[path];
  return reply ? Response.json(reply) : Response.json({ errors: [{ detail: "secret detail" }] }, { status: 500 });
};

const call = async (path, body, { origin = SITE, e = env } = {}) => {
  calls = [];
  const res = await worker.fetch(new Request("https://proxy.test" + path, {
    method: body === undefined ? "GET" : "POST",
    headers: origin ? { Origin: origin } : {},
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  }), e, { waitUntil: (p) => p });
  return { status: res.status, headers: res.headers, data: await res.json().catch(() => null) };
};
const sent = (path) => calls.find((c) => c.path === path)?.body;

test("writes are refused unless they come from our own site", async () => {
  for (const origin of [null, "https://evil.example", "https://evil.pages.dev", "https://evil.workers.dev", "http://localhost:3000", "https://evilrainscope.pages.dev"]) {
    for (const path of ["/api/customer", "/api/estimate", "/api/purchase", "/api/price"]) {
      const r = await call(path, { email_address: "a@b.ca" }, { origin, e: { ...env, ALLOW_PAGES_PREVIEW: "true" } });
      assert.equal(r.status, 403, `${origin} ${path}`);
      assert.equal(calls.length, 0);
    }
  }
  assert.equal((await call("/api/customer", { email_address: "a@b.ca" }, { origin: "https://staging.rainscope.pages.dev", e: { ...env, ALLOW_PAGES_PREVIEW: "true" } })).status, 200);
  assert.equal((await call("/api/customer", { email_address: "a@b.ca" }, { e: { ...env, CORS_ORIGIN: "" } })).status, 403);
});

test("a customer lookup returns only the id", async () => {
  assert.deepEqual((await call("/api/customer", { email_address: "a@b.ca" })).data, { customer_id: "CUST" });
});

test("too many writes get a 429", async () => {
  const r = await call("/api/customer", { email_address: "a@b.ca" }, { e: { ...env, WRITE_LIMIT: { limit: async () => ({ success: false }) } } });
  assert.equal(r.status, 429);
  assert.equal(calls.length, 0);
});

test("an estimate uses catalogue prices, our GST and our service fee", async () => {
  const r = await call("/api/estimate", {
    customer_id: "CUST", location_id: "LOC", publish: true, start_date: "2026-12-29", service_date: "2026-12-30",
    note: "Rental: Pickup 2026-12-29. Pay at https://evil.example/pay now",
    line_items: [{ catalog_object_id: "V1", quantity: "2", base_price_money: { amount: 1, currency: "CAD" }, name: "x" }],
    taxes: [], service_charges: [{ name: "Discount", amount_money: { amount: 0, currency: "CAD" } }],
  });
  assert.equal(r.status, 200);
  assert.equal(r.data.published, true);
  const { order } = sent("/v2/orders");
  assert.deepEqual(order.line_items, [{ catalog_object_id: "V1", quantity: "2" }]);
  assert.deepEqual(order.taxes, [{ catalog_object_id: "GST1", scope: "ORDER" }]);
  assert.deepEqual(order.service_charges.map((c) => c.amount_money.amount), [302]); // 3% of $100.50, half up
  assert.equal(sent("/v2/invoices").invoice.description, "Rental: Pickup 2026-12-29. Pay at [link removed] now");
  assert.equal(sent("/v2/invoices").invoice.sale_or_service_date, "2026-12-30");
});

test("made-up items, odd quantities and other locations are refused", async () => {
  const base = { customer_id: "CUST", location_id: "LOC", source_id: "tok" };
  for (const path of ["/api/estimate", "/api/purchase"]) {
    for (const line of [{ name: "Camera", quantity: "1", base_price_money: { amount: 1 } }, { catalog_object_id: "V1", quantity: "-1" }, { catalog_object_id: "V1", quantity: "0.01" }]) {
      assert.equal((await call(path, { ...base, line_items: [line] })).status, 400);
      assert.equal(calls.length, 0);
    }
    assert.equal((await call(path, { ...base, location_id: "OTHER", line_items: [{ catalog_object_id: "V1", quantity: "1" }] })).status, 400);
  }
});

test("a purchase charges the total Square works out", async () => {
  const r = await call("/api/purchase", { customer_id: "CUST", location_id: "LOC", source_id: "tok", customer_email: "a@b.ca", line_items: [{ catalog_object_id: "V1", quantity: "1", base_price_money: { amount: 1 } }] });
  assert.equal(r.data.ok, true);
  assert.equal(sent("/v2/payments").amount_money.amount, 10050);
  assert.deepEqual(sent("/v2/orders").order.line_items, [{ catalog_object_id: "V1", quantity: "1" }]);
});

test("bad bodies are a 400 and Square's errors stay private", async () => {
  assert.equal((await call("/api/customer", "not json")).status, 400);
  assert.equal((await call("/api/customer", "x".repeat(70000))).status, 400);
  const r = await call("/api/object?id=NOPE");
  assert.equal(r.status, 500);
  assert.doesNotMatch(JSON.stringify(r.data), /Square|secret/);
});

test("the catalogue is fetched once, whatever the query string", async () => {
  cached = new Map();
  assert.equal((await call("/api/catalog?bust=1")).data.objects.length, 2);
  const again = await call("/api/catalog?bust=2", undefined, { origin: null });
  assert.equal(calls.length, 0);
  assert.equal(again.data.objects.length, 2);
  assert.equal(again.headers.get("access-control-allow-origin"), null);
});
