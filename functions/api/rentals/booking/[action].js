import { appPost, bookingEnabled } from "../../../../lib/rentals-data.js";

// POST /api/rentals/booking/quote  -> app /api/website/quote
// POST /api/rentals/booking/order  -> app /api/website/order (makes the job and reserves the gear)
// Same-origin only; the browser never sees the app key or the Access token.
const PATHS = { quote: "/api/website/quote", order: "/api/website/order" };
const MAX_BODY = 16 * 1024;

export async function onRequestPost({ request, env, params }) {
  const path = PATHS[params.action];
  if (!path) return new Response("Not found", { status: 404 });
  if (!bookingEnabled(env)) {
    return Response.json({ ok: false, errors: [{ field: "form", message: "Online booking isn't switched on for this site yet." }] }, { status: 503 });
  }
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return new Response("Forbidden", { status: 403 });
  const text = await request.text();
  if (text.length > MAX_BODY) return Response.json({ ok: false, errors: [{ field: "form", message: "That request is too large." }] }, { status: 413 });
  let body;
  try { body = JSON.parse(text); } catch { return Response.json({ ok: false, errors: [{ field: "form", message: "Bad request." }] }, { status: 400 }); }
  try {
    const { status, data } = await appPost(env, path, body, request.headers.get("CF-Connecting-IP"), params.action === "order" ? request.headers.get("Cookie") : null);
    return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    const s = e.status;
    const msg = s >= 300 && s < 400
      ? "The booking service turned us away (Access). Please email rentals@rainscope.ca."
      : "We couldn't reach the booking service. Please try again, or email rentals@rainscope.ca.";
    return Response.json({ ok: false, errors: [{ field: "form", message: msg }], detail: String(e.message || e) }, { status: 502 });
  }
}
