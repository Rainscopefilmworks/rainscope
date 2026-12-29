import { enabled, getGear } from "../../../lib/rentals-data.js";
import { clip } from "../../../lib/rentals-pages.js";

// /rentals/<department>/<item>/ : serves the item page template with the item's own
// title, description and product data filled in for search engines and link previews.
export async function onRequestGet({ request, env, params, waitUntil }) {
  if (!enabled(env)) return env.ASSETS.fetch(request);

  const url = new URL(request.url);
  const tpl = await env.ASSETS.fetch(new URL("/rentals/item/", url).toString());
  let item = null;
  try {
    item = await getGear({ env, range: null, slug: params.slug, ip: request.headers.get("CF-Connecting-IP") });
  } catch (e) {
    // The app is down or erroring: say "try again later" (503), not "no such gear" (404), so
    // search engines keep the page. The page as built is sent and its script tries again.
    const headers = new Headers(tpl.headers);
    headers.delete("ETag");
    headers.delete("Content-Length");
    headers.set("Retry-After", "120");
    headers.set("Cache-Control", "no-store");
    return new Response(tpl.body, { status: 503, headers });
  }
  if (!item) {
    return new HTMLRewriter()
      .on("title", { element: (el) => el.setInnerContent("Gear not found · Rainscope Rentals") })
      .transform(new Response(tpl.body, { status: 404, headers: tpl.headers }));
  }

  const canonical = "https://rainscope.ca/rentals/" + item.departmentSlug + "/" + item.slug + "/";
  if (params.dept !== item.departmentSlug) {
    return Response.redirect(new URL("/rentals/" + item.departmentSlug + "/" + item.slug + "/" + url.search, url).toString(), 301);
  }
  const price = item.dayCents ? "$" + (item.dayCents / 100).toFixed(item.dayCents % 100 ? 2 : 0) + " a day" : "Price on request";
  const desc = (item.description || "").replace(/\s+/g, " ").trim();
  const metaDesc = clip("Rent the " + item.name + " in Vancouver from Rainscope. " + price + ", weekends bill 1 day. " + desc, 155);
  // Search titles hold about 60 characters: long gear names drop the brand first, then get cut at a whole word.
  const tail = " rental, Vancouver";
  const fits = (item.name + tail + " · Rainscope").length <= 60;
  const title = fits ? item.name + tail + " · Rainscope" : clip(item.name, 60 - tail.length) + tail;
  const ld = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: item.name,
    category: item.department,
    url: canonical,
    ...(item.imageUrl ? { image: new URL(item.imageUrl, url).toString() } : {}),
    ...(desc ? { description: desc.slice(0, 500) } : {}),
    ...(item.dayCents
      ? { offers: { "@type": "Offer", priceCurrency: "CAD", price: (item.dayCents / 100).toFixed(2), availability: "https://schema.org/InStock", url: canonical } }
      : {}),
  };
  const setAttr = (attr, value) => ({ element: (el) => el.setAttribute(attr, value) });

  return new HTMLRewriter()
    .on("title", { element: (el) => el.setInnerContent(title) })
    .on('meta[name="description"]', setAttr("content", metaDesc))
    .on('link[rel="canonical"]', setAttr("href", canonical))
    .on('meta[property="og:title"]', setAttr("content", title))
    .on('meta[property="og:description"]', setAttr("content", metaDesc))
    .on('meta[property="og:url"]', setAttr("content", canonical))
    .on('meta[property="og:image"]', { element: (el) => item.imageUrl && el.setAttribute("content", new URL(item.imageUrl, url).toString()) })
    .on("script#item-data", { element: (el) => el.setInnerContent(JSON.stringify(item).replace(/</g, "\\u003c"), { html: true }) })
    .on("script#item-ld", { element: (el) => el.setInnerContent(JSON.stringify(ld).replace(/</g, "\\u003c"), { html: true }) })
    .transform(new Response(tpl.body, { status: 200, headers: tpl.headers }));
}
