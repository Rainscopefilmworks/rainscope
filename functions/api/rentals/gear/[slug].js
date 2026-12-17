import { enabled, getGear, parseRange } from "../../../../lib/rentals-data.js";

// GET /api/rentals/gear/<slug>?source=square|app&from=&to=
export async function onRequestGet({ request, env, params, waitUntil }) {
  if (!enabled(env)) return new Response("Not found", { status: 404 });
  const url = new URL(request.url);
  const source = url.searchParams.get("source") === "app" ? "app" : "square";
  try {
    const item = await getGear({ env, ctx: { waitUntil }, source, range: parseRange(url.searchParams), slug: params.slug });
    if (!item) return Response.json({ error: "not_found" }, { status: 404 });
    return Response.json(item, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return Response.json({ error: "gear_unavailable", source, detail: String(e.message || e) }, { status: 502 });
  }
}
