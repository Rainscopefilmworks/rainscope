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
async function getGroups(env) {
  try {
    const cat = await appFetch(env, "/api/website/catalogue");
    return (cat.groups || []).map((g) => ({
      slug: g.slug, name: g.name, optionLabel: g.optionLabel,
      options: (g.options || []).map((o) => ({ slug: o.slug, label: o.label })),
    }));
  } catch (e) {
    return [];
  }
}

export async function getCatalog({ env, range }) {
  const [data, groups] = await Promise.all([
    appFetch(env, "/api/website/rentals" + rangeQuery(range)),
    getGroups(env),
  ]);
  return { source: "app", appStatus: "ok", ...hideFreeItems(viaAppProxy(data)), groups };
}

export async function getGear({ env, range, slug }) {
  try {
    const item = { source: "app", ...viaAppProxy(await appFetch(env, "/api/website/rentals/" + encodeURIComponent(slug) + rangeQuery(range))) };
    // If this gear type is one option of a website group, send the group's other priced options so the page can offer them.
    try {
      const cat = await appFetch(env, "/api/website/catalogue");
      const g = (cat.groups || []).find((x) => (x.options || []).some((o) => o.slug === slug));
      if (g) {
        const options = g.options
          .filter((o) => o.priceOnRequest || (o.dayRate && o.dayRate.cents > 0))
          .map((o) => ({ slug: o.slug, label: o.label, dayCents: o.priceOnRequest ? 0 : o.dayRate.cents }));
        if (options.length >= 2 && options.some((o) => o.slug === slug)) item.group = { name: g.name, optionLabel: g.optionLabel, options };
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
