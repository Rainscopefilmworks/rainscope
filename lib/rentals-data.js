// Rentals data for the website, shared by the Pages Functions.
//
// Two sources, one shape:
//   "square" (default): the live Square catalog through rainscope-square-proxy, so every
//            current item and photo shows. No availability; billed days come from the app.
//   "app":   the Rainscope app on RS-server (/api/website/rentals, with the website API key), through the Access service
//            token. This is where availability and real data will come from once the
//            gear import is done. Staging only shows demo gear there today.
//
// Shape: { source, range, departments: [{slug,name,count}], items: [card], total }
// card:  { slug, name, maker, department, departmentSlug, dayCents, weekendCents,
//          weekCents, priceOnRequest, imageUrl, units, freeForDates, timesRented }

const SQUARE_CATALOG = "https://rainscope-square-proxy.sweet-queen-15c3.workers.dev/api/catalog";
const SQUARE_LOCATION_ID = "L5CDX7TRVDN0C";
export const DEFAULT_APP_API_BASE = "https://staging-app.rainscope.ca";
const WEEK_BILLED_DAYS = 4;

// Same lists as js/square-config.js (RENTALS_EXCLUDE_CATEGORIES).
const EXCLUDE_CATEGORIES = [
  "labour", "services", "service", "a tile on the streets", "hidden",
  "stuckonset", "locations (ex)", "location (ex)", "tape", "crafty/catering",
];

export function slugify(s) {
  return String(s || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function enabled(env) {
  // The key is enough on production (no Access in front of /api/website/*); the Access
  // service token is only needed while the app sits behind Access (staging).
  return Boolean(env.APP_WEBSITE_API_KEY);
}

export function parseRange(params) {
  const from = params.get("from");
  const to = params.get("to");
  const re = /^\d{4}-\d{2}-\d{2}$/;
  if (!from || !to || !re.test(from) || !re.test(to) || to <= from) return null;
  return { from, to };
}

// Access service token headers, only when set (staging). Production has no Access.
function accessHeaders(env) {
  return env.APP_ACCESS_CLIENT_ID && env.APP_ACCESS_CLIENT_SECRET
    ? { "CF-Access-Client-Id": env.APP_ACCESS_CLIENT_ID, "CF-Access-Client-Secret": env.APP_ACCESS_CLIENT_SECRET }
    : {};
}

export async function appFetch(env, path) {
  const base = env.APP_API_BASE || DEFAULT_APP_API_BASE;
  const res = await fetch(new URL(path, base).toString(), {
    headers: {
      ...accessHeaders(env),
      "X-API-Key": env.APP_WEBSITE_API_KEY || "",
      Accept: "application/json",
    },
    redirect: "manual",
  });
  const type = res.headers.get("content-type") || "";
  if (!res.ok || !type.includes("json")) {
    const err = new Error("app_" + res.status);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

// The app sends photo addresses as paths ("/api/website/photo/<slug>"). The app sits behind
// Access, so the browser loads them through this site's own /api/app proxy, which adds the token.
export function viaAppProxy(value) {
  if (Array.isArray(value)) return value.map(viaAppProxy);
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = k === "imageUrl" && typeof v === "string" && v.startsWith("/api/") ? "/api/app/" + v.slice(5) : viaAppProxy(v);
    }
    return out;
  }
  return value;
}

function rangeQuery(range) {
  return range ? "?from=" + range.from + "&to=" + range.to : "";
}

// ---------- Square ----------

async function squareObjects(ctx) {
  const cache = caches.default;
  const key = new Request("https://cache.rainscope.internal/square-catalog-v1");
  const hit = await cache.match(key);
  if (hit) return hit.json();
  const res = await fetch(SQUARE_CATALOG);
  if (!res.ok) throw new Error("square_" + res.status);
  const data = await res.json();
  const objects = Array.isArray(data && data.objects) ? data.objects : [];
  const out = new Response(JSON.stringify(objects), {
    headers: { "Content-Type": "application/json", "Cache-Control": "max-age=300" },
  });
  ctx.waitUntil(cache.put(key, out.clone()));
  return objects;
}

function squareItems(objects) {
  const images = new Map();
  const cats = new Map();
  for (const o of objects) {
    if (o.type === "IMAGE" && o.image_data) images.set(o.id, o.image_data.url);
    if (o.type === "CATEGORY" && !o.is_deleted && o.category_data) cats.set(o.id, o.category_data.name);
  }
  const items = [];
  const seen = new Set();
  for (const it of objects) {
    if (it.type !== "ITEM" || it.is_deleted || !it.item_data) continue;
    const d = it.item_data;
    if ((d.product_type || "REGULAR").toUpperCase() !== "REGULAR") continue;
    const catIds = [d.category_id, d.reporting_category && d.reporting_category.id]
      .concat((d.categories || []).map((c) => c && c.id))
      .filter(Boolean);
    const catNames = catIds.map((id) => cats.get(id)).filter(Boolean);
    if (catNames.some((n) => EXCLUDE_CATEGORIES.includes(n.trim().toLowerCase()))) continue;
    const present = it.present_at_location_ids || [];
    const absent = it.absent_at_location_ids || [];
    if (absent.includes(SQUARE_LOCATION_ID)) continue;
    if (present.length && !present.includes(SQUARE_LOCATION_ID) && !it.present_at_all_locations) continue;

    const v = (d.variations || [])[0];
    const money = v && v.item_variation_data && v.item_variation_data.price_money;
    const day = money ? Number(money.amount) || 0 : 0;
    const department = catNames[0] || "Other";
    let slug = slugify(d.name);
    if (!slug) continue;
    while (seen.has(slug)) slug += "-2";
    seen.add(slug);
    const imageId = (d.image_ids || [])[0];
    items.push({
      id: it.id,
      slug,
      name: d.name,
      maker: null,
      department,
      departmentSlug: slugify(department),
      dayCents: day,
      weekendCents: day,
      weekCents: day * WEEK_BILLED_DAYS,
      priceOnRequest: day === 0,
      imageUrl: imageId ? images.get(imageId) || null : null,
      units: null,
      freeForDates: null,
      timesRented: 0,
      description: d.description_plaintext || stripHtml(d.description_html || d.description || ""),
    });
  }
  return items;
}

function stripHtml(s) {
  return String(s).replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").trim();
}

function departmentsOf(items) {
  const m = new Map();
  for (const it of items) {
    const d = m.get(it.departmentSlug) || { slug: it.departmentSlug, name: it.department, count: 0 };
    d.count += 1;
    m.set(it.departmentSlug, d);
  }
  return [...m.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

async function billedDaysFromApp(env, range) {
  if (!range) return { range: null, appStatus: null };
  try {
    const data = await appFetch(env, "/api/website/rentals" + rangeQuery(range));
    return { range: data.range, appStatus: "ok" };
  } catch (e) {
    return { range: { ...range, billedDays: null }, appStatus: String(e.message || e) };
  }
}

// ---------- Public entry points ----------

export async function getCatalog({ env, ctx, source, range }) {
  if (source === "app") {
    const data = await appFetch(env, "/api/website/rentals" + rangeQuery(range));
    return { source: "app", appStatus: "ok", ...viaAppProxy(data) };
  }
  const [objects, days] = await Promise.all([squareObjects(ctx), billedDaysFromApp(env, range)]);
  const items = squareItems(objects).map(({ description, id, ...card }) => card);
  return {
    source: "square",
    appStatus: days.appStatus,
    range: days.range,
    departments: departmentsOf(items),
    items,
    total: items.length,
  };
}

export async function getGear({ env, ctx, source, range, slug }) {
  if (source === "app") {
    try {
      return { source: "app", ...viaAppProxy(await appFetch(env, "/api/website/rentals/" + encodeURIComponent(slug) + rangeQuery(range))) };
    } catch (e) {
      if (e.status === 404) return null;
      throw e;
    }
  }
  const [objects, days] = await Promise.all([squareObjects(ctx), billedDaysFromApp(env, range)]);
  const all = squareItems(objects);
  const item = all.find((x) => x.slug === slug);
  if (!item) return null;
  const strip = ({ description, id, ...card }) => card;
  const sameDept = all.filter((x) => x.slug !== slug && x.departmentSlug === item.departmentSlug);
  return {
    source: "square",
    appStatus: days.appStatus,
    ...strip(item),
    description: item.description,
    specs: [],
    kit: [],
    // Past-order pairing needs the app's job history; until then, Square has none.
    rentedWith: [],
    similar: sameDept.slice(0, 5).map(strip),
    range: days.range,
  };
}

// ---------- Booking (quote + order) ----------
// Calls the app's website API (docs/website-api.md in the app repo): POST /api/website/quote and
// /api/website/order. Access lets us in with the service token; the app itself also wants its
// WEBSITE_API_KEY, which this site keeps as the secret APP_WEBSITE_API_KEY (never sent to browsers).
export function bookingEnabled(env) {
  return enabled(env) && Boolean(env.APP_WEBSITE_API_KEY);
}

export async function appPost(env, path, body, visitorIp) {
  const base = env.APP_API_BASE || DEFAULT_APP_API_BASE;
  const res = await fetch(new URL(path, base).toString(), {
    method: "POST",
    headers: {
      ...accessHeaders(env),
      "X-API-Key": env.APP_WEBSITE_API_KEY,
      "X-End-User-IP": visitorIp || "",
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(body),
    redirect: "manual",
  });
  const type = res.headers.get("content-type") || "";
  if (!type.includes("json")) {
    const err = new Error("app_" + res.status);
    err.status = res.status;
    throw err;
  }
  return { status: res.status, data: await res.json() };
}
