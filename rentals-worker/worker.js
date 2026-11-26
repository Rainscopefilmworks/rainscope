// Rainscope rentals Worker: the website's rentals API, talking to AdamRMS through n8n (W5c/W5q/W5o).
// Ported from the billing-stack repo's rs-stack/website-test/worker.js (tested there 2026-10-19/21). The Square proxy
// (worker/) is a separate Worker and isn't touched: it's the fallback until RENTALS_BACKEND flips (see README.md).
//
// Routes (all under /api/rentals/): GET config, GET catalog, POST quote, POST availability, POST order, GET photo/<key>.
// Production: route rainscope.ca/api/rentals/* (same origin as the site, no CORS). Previews: its workers.dev address,
// with CORS for the Pages preview and localhost origins (ALLOW_ORIGINS).
//
// Vars (wrangler.jsonc): N8N_BASE, TURNSTILE_SITE_KEY, CATALOG_TTL, ALLOW_ORIGINS. Secrets (wrangler secret put):
// N8N_SECRET (= IN_WEBHOOK_SECRET in .env.prod), TURNSTILE_SECRET. Bindings: PHOTOS (R2, AdamRMS's bucket),
// ORDER_LIMIT and QUOTE_LIMIT (rate limits, per IP).

const MAX_BODY = 16 * 1024;
const PHOTO_PREFIX = '/api/rentals/photo/';

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const method = req.method.toUpperCase();
    if (method === 'OPTIONS') return cors(env, req, new Response(null, { status: 204 }));
    return cors(env, req, await route(req, env, ctx, url, method));
  },
};

async function route(req, env, ctx, url, method) {
  try {
    if (url.pathname === '/api/rentals/config' && method === 'GET') {
      return json({ turnstileSiteKey: env.TURNSTILE_SITE_KEY || null });
    }
    if (url.pathname === '/api/rentals/catalog' && method === 'GET') {
      const catalog = await getCatalog(env, ctx);
      return json(publicCatalog(catalog, url.origin), 200, { 'Cache-Control': 'no-store' });
    }
    if (url.pathname === '/api/rentals/quote' && method === 'POST') {
      if (!(await allowed(env.QUOTE_LIMIT, req))) return json({ ok: false, errors: [{ field: 'form', message: 'Too many requests. Please wait a minute.' }] }, 429);
      const body = await readBody(req);
      if (!body) return badRequest();
      const answer = await n8n(env, 'w5-quote', quoteRequest(body));
      return json(strip(answer.body), answer.status);
    }
    if (url.pathname === '/api/rentals/availability' && method === 'POST') {
      if (!(await allowed(env.QUOTE_LIMIT, req))) return json({ ok: false, errors: [{ field: 'form', message: 'Too many requests. Please wait a minute.' }] }, 429);
      const body = await readBody(req);
      if (!body) return badRequest();
      return json(await availability(env, ctx, str(body.pickup, 10), str(body.return, 10)));
    }
    if (url.pathname === '/api/rentals/order' && method === 'POST') {
      if (!(await allowed(env.ORDER_LIMIT, req))) return json({ ok: false, errors: [{ field: 'form', message: 'Too many bookings from here. Please wait a minute or call us.' }] }, 429);
      const body = await readBody(req);
      if (!body) return badRequest();
      if (!(await turnstileOk(env, body.turnstile, req))) {
        return json({ ok: false, errors: [{ field: 'turnstile', message: 'Please complete the check and try again.' }] }, 400);
      }
      const answer = await n8n(env, 'w5-order', orderRequest(body));
      return json(strip(answer.body), answer.status);
    }
    if (url.pathname.startsWith(PHOTO_PREFIX) && (method === 'GET' || method === 'HEAD')) {
      return photo(env, ctx, decodeURIComponent(url.pathname.slice(PHOTO_PREFIX.length)));
    }
    return json({ error: 'Not found' }, 404);
  } catch (err) {
    console.error(err && err.stack ? err.stack : err);
    return json({ ok: false, errors: [{ field: 'form', message: 'Something went wrong on our side. Please try again, or email rentals@rainscope.ca.' }] }, 502);
  }
}

// --- CORS: only for previews and local dev; production is same-origin ------------------------------------------------
// ALLOW_ORIGINS: comma-separated origins; a leading "*." matches any subdomain (e.g. https://*.rainscope.pages.dev).

function originAllowed(env, origin) {
  if (!origin) return false;
  return String(env.ALLOW_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean).some((rule) => {
    const m = rule.match(/^(https?:\/\/)\*\.(.+)$/);
    if (!m) return origin === rule;
    return origin.startsWith(m[1]) && origin.slice(m[1].length).endsWith('.' + m[2]);
  });
}

function cors(env, req, res) {
  const origin = req.headers.get('Origin');
  if (!originAllowed(env, origin)) return res;
  const out = new Response(res.body, res);
  out.headers.set('Access-Control-Allow-Origin', origin);
  out.headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  out.headers.set('Access-Control-Allow-Headers', 'Content-Type');
  out.headers.set('Access-Control-Max-Age', '600');
  out.headers.append('Vary', 'Origin');
  return out;
}

// --- n8n ---------------------------------------------------------------------------------------------------------

async function n8n(env, hook, payload) {
  const res = await fetch(`${env.N8N_BASE.replace(/\/$/, '')}/webhook/${hook}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-RS-Webhook-Secret': env.N8N_SECRET },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { /* n8n's HTML/text errors */ }
  // n8n answers checks with 200 { ok: false, errors }; a failed run is a 500 with no reason worth showing
  if (!res.ok || !body || typeof body !== 'object') {
    console.error(`n8n ${hook} → ${res.status}: ${text.slice(0, 300)}`);
    throw new Error(`n8n ${hook} failed (${res.status})`);
  }
  return { status: 200, body };
}

// The catalog, cached for CATALOG_TTL seconds. The photo route uses it too, so only photos of gear on show are served.
async function getCatalog(env, ctx) {
  const cache = caches.default;
  const key = new Request('https://rentals-cache.internal/w5-catalog');
  const hit = await cache.match(key);
  if (hit) return hit.json();
  const { body } = await n8n(env, 'w5-catalog', {});
  if (!body.ok || !Array.isArray(body.items)) throw new Error('w5-catalog returned no items');
  const ttl = Number(env.CATALOG_TTL || 120);
  ctx.waitUntil(cache.put(key, new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json', 'Cache-Control': `max-age=${ttl}` } })));
  return body;
}

// How many of each item are free for these dates: W5q for every item at qty 1, in batches of its 25-item limit.
// Each item's `free` comes from the same clash rule the booking uses.
const QUOTE_BATCH = 25;
async function availability(env, ctx, pickup, ret) {
  const catalog = await getCatalog(env, ctx);
  const slugs = catalog.items.map((it) => it.slug);
  const batches = [];
  for (let i = 0; i < slugs.length; i += QUOTE_BATCH) batches.push(slugs.slice(i, i + QUOTE_BATCH));
  const answers = await Promise.all((batches.length ? batches : [[]]).map((b) =>
    n8n(env, 'w5-quote', { pickup, return: ret, items: b.map((slug) => ({ slug, qty: 1 })) }).then((a) => a.body)));
  // Date errors are the same in every batch; an empty catalog's "add an item" isn't the customer's problem
  const errors = (answers[0].errors || []).filter((e) => e.field !== 'items');
  if (errors.length) return { ok: false, errors };
  const items = {};
  for (const a of answers) for (const it of a.items || []) items[it.slug] = { free: Number(it.free || 0) };
  for (const it of catalog.items) {
    if (!items[it.slug]) items[it.slug] = { free: 0 };
    items[it.slug].units = it.units;
  }
  return { ok: true, pickup: answers[0].pickup, return: answers[0].return, days: answers[0].days, items };
}

// What the browser (and the site's build) gets: the catalog with photo keys turned into this Worker's full photo
// addresses, so the same catalog works on rainscope.ca, previews and in the built item pages
function publicCatalog(c, origin) {
  return {
    version: c.version, currency: c.currency, categories: c.categories,
    items: c.items.map((it) => ({ ...it, photos: it.photos.map((k) => origin + PHOTO_PREFIX + k.split('/').map(encodeURIComponent).join('/')) })),
  };
}

// --- requests: only the fields W5 reads, size-limited (n8n checks them again) ------------------------------------

async function readBody(req) {
  const len = Number(req.headers.get('Content-Length') || 0);
  if (len > MAX_BODY) return null;
  const text = await req.text();
  if (text.length > MAX_BODY) return null;
  try { const b = JSON.parse(text); return b && typeof b === 'object' && !Array.isArray(b) ? b : null; } catch { return null; }
}

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

function quoteRequest(b) {
  const items = (Array.isArray(b.items) ? b.items : []).slice(0, 30)
    .map((i) => ({ slug: str(i && i.slug, 100), qty: Number(i && i.qty) }));
  return { pickup: str(b.pickup, 10), return: str(b.return, 10), items };
}

function orderRequest(b) {
  const c = b.customer && typeof b.customer === 'object' ? b.customer : {};
  return {
    ...quoteRequest(b),
    key: str(b.key, 64),
    customer: { name: str(c.name, 120), email: str(c.email, 200), phone: str(c.phone, 30), company: str(c.company, 120), notes: str(c.notes, 1000) },
  };
}

// The quote's `assign` (the asset IDs W5o will book) never reaches the browser
function strip(body) {
  if (Array.isArray(body)) return body.map(strip);
  if (!body || typeof body !== 'object') return body;
  const out = {};
  for (const [k, v] of Object.entries(body)) if (k !== 'assign') out[k] = strip(v);
  return out;
}

// --- protection ----------------------------------------------------------------------------------------------------

async function turnstileOk(env, token, req) {
  if (typeof token !== 'string' || !token || token.length > 2048) return false;
  const form = new FormData();
  form.append('secret', env.TURNSTILE_SECRET);
  form.append('response', token);
  const ip = req.headers.get('CF-Connecting-IP');
  if (ip) form.append('remoteip', ip);
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
  const data = await res.json().catch(() => ({}));
  return data.success === true;
}

async function allowed(limiter, req) {
  if (!limiter) return true;
  const { success } = await limiter.limit({ key: req.headers.get('CF-Connecting-IP') || 'local' });
  return success;
}

// --- photos (website-plan.md decision 11): straight from R2, only for photos in the current catalog ---------------

async function photo(env, ctx, key) {
  const catalog = await getCatalog(env, ctx);
  if (!catalog.items.some((it) => it.photos.includes(key))) return new Response('Not found', { status: 404 });
  const obj = await env.PHOTOS.get(key);
  if (!obj) return new Response('Not found', { status: 404 });
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set('ETag', obj.httpEtag);
  headers.set('Cache-Control', 'public, max-age=86400'); // keys are unique per upload, so a photo never changes
  return new Response(obj.body, { headers });
}

// --- helpers -------------------------------------------------------------------------------------------------------

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers } });
}

function badRequest() {
  return json({ ok: false, errors: [{ field: 'form', message: 'That request wasn’t understood. Please reload the page.' }] }, 400);
}
