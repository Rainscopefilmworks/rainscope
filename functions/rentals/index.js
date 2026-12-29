import { enabled, rentalsPage } from "../../lib/rentals-pages.js";

// /rentals/ : the gear page with the first cards and the department links already in it.
export async function onRequestGet({ request, env }) {
  if (!enabled(env)) return env.ASSETS.fetch(request);
  const url = new URL(request.url);
  // Departments used to be /rentals/?dept=lighting. They have their own pages now.
  const dept = url.searchParams.get("dept");
  if (dept && /^[a-z0-9-]+$/.test(dept)) {
    url.searchParams.delete("dept");
    if (dept !== "all") url.pathname = "/rentals/" + dept + "/";
    return Response.redirect(url.toString(), 301);
  }
  return rentalsPage({ request, env, deptSlug: null });
}
