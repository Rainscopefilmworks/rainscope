import { appPost, bookingEnabled } from "../../../lib/rentals-data.js";

// GET /api/rentals/calendar -> app /api/website/calendar
// The days the date picker greys out (stat holidays and closure days) and the earliest pickup that can be booked online.
// That date moves forward at 3 pm Vancouver time, so it is cached for a minute at the edge and not in browsers.
export async function onRequestGet({ request, env }) {
  if (!bookingEnabled(env)) return Response.json({ ok: false, weekdaysOnly: true, closed: [] }, { status: 503 });
  try {
    const { status, data } = await appPost(env, "/api/website/calendar", {}, request.headers.get("CF-Connecting-IP"));
    return Response.json(data, { status, headers: { "Cache-Control": status === 200 ? "public, max-age=0, s-maxage=60" : "no-store" } });
  } catch (e) {
    return Response.json({ ok: false, weekdaysOnly: true, closed: [], detail: String(e.message || e) }, { status: 502 });
  }
}
