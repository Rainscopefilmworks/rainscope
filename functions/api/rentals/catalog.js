import { enabled, getCatalog, parseRange } from "../../../lib/rentals-data.js";

// GET /api/rentals/catalog?from=YYYY-MM-DD&to=YYYY-MM-DD
export async function onRequestGet({ request, env, waitUntil }) {
  if (!enabled(env)) return new Response("Not found", { status: 404 });
  const url = new URL(request.url);
  try {
    const data = await getCatalog({ env, range: parseRange(url.searchParams), ip: request.headers.get("CF-Connecting-IP") });
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return Response.json({ error: "catalog_unavailable", detail: String(e.message || e) }, { status: 502 });
  }
}
