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

// Reads with no dates (the gear list, one gear page, the groups) change slowly, so each Cloudflare
// location keeps the answer for FRESH_SECONDS and reuses it, and keeps an older copy for STALE_SECONDS to
// fall back on when the app is slow, down or rate-limiting. Reads with dates (availability) are never kept.
// Without this a burst of page visits, or a search engine crawl, hits the app's per-minute read limit.
const FRESH_SECONDS = 120;
const STALE_SECONDS = 3600;

async function appGet(env, path, ip) {
  const base = env.APP_API_BASE || DEFAULT_APP_API_BASE;
  const res = await fetch(new URL(path, base).toString(), {
    headers: {
      ...accessHeaders(env),
      "X-API-Key": env.APP_WEBSITE_API_KEY || "",
      // The visitor, so the app counts reads per visitor and not all against this site's one key.
      ...(ip ? { "X-End-User-IP": ip } : {}),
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

export async function appFetch(env, path, ip) {
  const cache = !path.includes("from=") && typeof caches !== "undefined" ? caches.default : null;
  if (!cache) return appGet(env, path, ip);
  // The key is only a label for the cache: it includes the app address so staging and production never mix.
  const key = new Request("https://app-cache.invalid/" + encodeURIComponent((env.APP_API_BASE || DEFAULT_APP_API_BASE) + path));
  let kept = null;
  try {
    const hit = await cache.match(key);
    if (hit) {
      const at = Number(hit.headers.get("X-Cached-At")) || 0;
      kept = await hit.json();
      if (Date.now() - at < FRESH_SECONDS * 1000) {
        if (kept && kept.__notFound) { const e = new Error("app_404"); e.status = 404; throw e; }
        return kept;
      }
    }
  } catch (e) {
    if (e.status === 404) throw e;
    kept = null;
  }
  const store = (value) => cache.put(key, new Response(JSON.stringify(value), {
    headers: { "Content-Type": "application/json", "X-Cached-At": String(Date.now()), "Cache-Control": "max-age=" + STALE_SECONDS },
  })).catch(() => {});
  try {
    const data = await appGet(env, path, ip);
    await store(data);
    return data;
  } catch (e) {
    if (e.status === 404) { await store({ __notFound: true }); throw e; }
    // Rate limit, app error or timeout: an older copy is better than an error page.
    if (kept && !kept.__notFound) return kept;
    throw e;
  }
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

// $0 accessories (cables, caps, cases that come with a main item) are not for hire on their own,
// so they stay out of the public list. "Ask us" items (no price set) stay. Easy to undo: remove this call.
function hideFreeItems(data) {
  if (!data || !Array.isArray(data.items)) return data;
  const gone = data.items.filter((i) => !i.priceOnRequest && !i.dayCents);
  if (!gone.length) return data;
  const items = data.items.filter((i) => !gone.includes(i));
  const byDept = new Map(), bySub = new Map();
  for (const i of gone) {
    byDept.set(i.departmentSlug, (byDept.get(i.departmentSlug) || 0) + 1);
    if (i.subcategorySlug) bySub.set(i.departmentSlug + "/" + i.subcategorySlug, (bySub.get(i.departmentSlug + "/" + i.subcategorySlug) || 0) + 1);
  }
  const departments = (data.departments || [])
    .map((d) => ({
      ...d,
      count: d.count - (byDept.get(d.slug) || 0),
      ...(d.subcategories ? { subcategories: d.subcategories.map((s) => ({ ...s, count: s.count - (bySub.get(d.slug + "/" + s.slug) || 0) })).filter((s) => s.count > 0) } : {}),
    }))
    .filter((d) => d.count > 0);
  return { ...data, items, departments, total: items.length };
}

// Website groups (several gear types shown as one listing with a picker) come from the app's catalogue
// feed, not the rentals feed. Only the slugs and labels are used; prices and availability stay on the items.
// If the feed is missing or fails, the list simply shows plain gear types.
// A group can carry its own photo that overrides its items' photos: groups[].photos (a list of photo addresses,
// the first being the one to use). The app may send a plain path or its full address; either way the browser must
// load it through this site's /api/app proxy (the app sits behind Access), like item photos.
function groupPhoto(g, env) {
  const p = Array.isArray(g.photos) ? g.photos[0] : g.imageUrl;
  const raw = typeof p === "string" ? p : p && (p.url || p.imageUrl || p.src);
  if (typeof raw !== "string" || !raw) return null;
  try {
    const base = new URL(env.APP_API_BASE || DEFAULT_APP_API_BASE);
    const u = new URL(raw, base);
    if (u.host === base.host && u.pathname.startsWith("/api/")) return "/api/app/" + u.pathname.slice(5) + u.search;
    return raw;
  } catch (e) {
    return null;
  }
}

async function getGroups(env, ip) {
  try {
    const cat = await appFetch(env, "/api/website/catalogue", ip);
    return (cat.groups || []).map((g) => ({
      slug: g.slug, name: g.name, optionLabel: g.optionLabel, imageUrl: groupPhoto(g, env),
      options: (g.options || []).map((o) => ({ slug: o.slug, label: o.label })),
    }));
  } catch (e) {
    return [];
  }
}

export async function getCatalog({ env, range, ip }) {
  const [data, groups] = await Promise.all([
    appFetch(env, "/api/website/rentals" + rangeQuery(range), ip),
    getGroups(env, ip),
  ]);
  return { source: "app", appStatus: "ok", ...hideFreeItems(viaAppProxy(data)), groups };
}

export async function getGear({ env, range, slug, ip }) {
  try {
    const item = { source: "app", ...viaAppProxy(await appFetch(env, "/api/website/rentals/" + encodeURIComponent(slug) + rangeQuery(range), ip)) };
    // If this gear type is one option of a website group, send the group's other priced options so the page can offer them.
    try {
      const cat = await appFetch(env, "/api/website/catalogue", ip);
      const g = (cat.groups || []).find((x) => (x.options || []).some((o) => o.slug === slug));
      if (g) {
        const options = g.options
          .filter((o) => o.priceOnRequest || (o.dayRate && o.dayRate.cents > 0))
          .map((o) => ({ slug: o.slug, label: o.label, dayCents: o.priceOnRequest ? 0 : o.dayRate.cents }));
        if (options.length >= 2 && options.some((o) => o.slug === slug)) item.group = { name: g.name, optionLabel: g.optionLabel, options, imageUrl: groupPhoto(g, env) };
      }
    } catch (e) { /* no group info: show the plain item page */ }
    return item;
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

export async function appPost(env, path, body, visitorIp, visitorCookie) {
  const base = env.APP_API_BASE || DEFAULT_APP_API_BASE;
  const res = await fetch(new URL(path, base).toString(), {
    method: "POST",
    headers: {
      ...accessHeaders(env),
      "X-API-Key": env.APP_WEBSITE_API_KEY,
      "X-End-User-IP": visitorIp || "",
      // The visitor's own cookies (the app's portal sign-in), so the app can tell which client is signed in. Never stored here.
      ...(visitorCookie ? { "X-Visitor-Cookie": visitorCookie } : {}),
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
