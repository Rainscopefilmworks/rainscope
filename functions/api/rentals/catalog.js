import { enabled, getCatalog, parseRange } from "../../../lib/rentals-data.js";

// GET /api/rentals/catalog?source=square|app&from=YYYY-MM-DD&to=YYYY-MM-DD
export async function onRequestGet({ request, env, waitUntil }) {
  if (!enabled(env)) return new Response("Not found", { status: 404 });
  const url = new URL(request.url);
  const source = url.searchParams.get("source") === "app" ? "app" : "square";
  try {
    const data = await getCatalog({ env, ctx: { waitUntil }, source, range: parseRange(url.searchParams) });
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return Response.json({ error: "catalog_unavailable", source, detail: String(e.message || e) }, { status: 502 });
  }
}
