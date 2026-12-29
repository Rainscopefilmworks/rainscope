import { enabled, getGear, parseRange } from "../../../../lib/rentals-data.js";

// GET /api/rentals/gear/<slug>?from=&to=
export async function onRequestGet({ request, env, params, waitUntil }) {
  if (!enabled(env)) return new Response("Not found", { status: 404 });
  const url = new URL(request.url);
  try {
    const item = await getGear({ env, range: parseRange(url.searchParams), slug: params.slug, ip: request.headers.get("CF-Connecting-IP") });
    if (!item) return Response.json({ error: "not_found" }, { status: 404 });
    return Response.json(item, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return Response.json({ error: "gear_unavailable", detail: String(e.message || e) }, { status: 502 });
  }
}
