import { enabled, rentalsPage } from "../../../lib/rentals-pages.js";

// /rentals/<department>/ : for example /rentals/lighting/. Departments come from the Rainscope app.
const OWN_PAGES = ["item", "quote"]; // real pages in this folder, not departments

export async function onRequestGet({ request, env, params }) {
  if (!enabled(env) || OWN_PAGES.includes(params.dept)) return env.ASSETS.fetch(request);
  const url = new URL(request.url);
  if (!url.pathname.endsWith("/")) {
    url.pathname += "/";
    return Response.redirect(url.toString(), 301);
  }
  return rentalsPage({ request, env, deptSlug: params.dept });
}
