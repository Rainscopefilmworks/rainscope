// Rentals data for the website, shared by the Pages Functions.
//
// One source: the Rainscope app (/api/website/rentals, with the website API key).
//
// Shape: { source, range, departments: [{slug,name,count}], items: [card], total }
// card:  { slug, name, maker, department, departmentSlug, dayCents, weekendCents,
//          weekCents, priceOnRequest, imageUrl, units, freeForDates, timesRented }

export const DEFAULT_APP_API_BASE = "https://staging-app.rainscope.ca";
const WEEK_BILLED_DAYS = 4;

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

// ---------- Public entry points ----------

export async function getCatalog({ env, range }) {
  const data = await appFetch(env, "/api/website/rentals" + rangeQuery(range));
  return { source: "app", appStatus: "ok", ...viaAppProxy(data) };
}

export async function getGear({ env, range, slug }) {
  try {
    return { source: "app", ...viaAppProxy(await appFetch(env, "/api/website/rentals/" + encodeURIComponent(slug) + rangeQuery(range))) };
  } catch (e) {
    if (e.status === 404) return null;
    throw e;
  }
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
