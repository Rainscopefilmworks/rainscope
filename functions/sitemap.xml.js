import { enabled, getCatalog } from "../lib/rentals-data.js";

// /sitemap.xml : the site's own sitemap (built by sitemap.njk) plus the rentals department and
// gear pages, which come from the Rainscope app and so aren't known at build time.
// /rentals/quote/ and /rentals/item/ are not gear pages and stay out. If the app is slow or down,
// or rentals are closed, the plain sitemap goes out unchanged.
const DOMAIN = "https://rainscope.ca";
const APP_TIMEOUT_MS = 4000;
const xml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

async function catalogue(env, ip) {
  let timer;
  try {
    return await Promise.race([
      getCatalog({ env, range: null, ip }),
      new Promise((_, no) => { timer = setTimeout(() => no(new Error("app_timeout")), APP_TIMEOUT_MS); }),
    ]);
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function onRequestGet({ request, env }) {
  const base = await env.ASSETS.fetch(request);
  if (!base.ok || !enabled(env)) return base;
  const text = await base.text();
  const out = (body) => {
    const headers = new Headers(base.headers);
    headers.delete("ETag");
    headers.delete("Content-Length");
    return new Response(body, { status: 200, headers });
  };

  // Holiday closure: the rentals page has no gear grid and departments go to the closed sign.
  const rentals = await env.ASSETS.fetch(new URL("/rentals/", request.url).toString());
  if (!(await rentals.text()).includes('id="rs-grid"')) return out(text);

  const data = await catalogue(env, request.headers.get("CF-Connecting-IP"));
  if (!data) return out(text);

  const urls = [];
  for (const d of data.departments || []) urls.push("/rentals/" + encodeURIComponent(d.slug) + "/");
  for (const i of data.items || []) {
    if (i.departmentSlug && i.slug) urls.push("/rentals/" + encodeURIComponent(i.departmentSlug) + "/" + encodeURIComponent(i.slug) + "/");
  }
  const have = new Set([...text.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]));
  const add = [...new Set(urls)]
    .map((u) => DOMAIN + u)
    .filter((u) => !have.has(u))
    .map((u) => "  <url>\n    <loc>" + xml(u) + "</loc>\n  </url>\n")
    .join("");
  return out(text.replace("</urlset>", add + "</urlset>"));
}
