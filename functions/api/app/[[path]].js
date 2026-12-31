// Same-origin proxy from the website to the Rainscope app's API on RS-server.
//
//   https://<site>/api/app/<path>  ->  ${APP_API_BASE}/api/<path>
//
// The app sits behind Cloudflare Access, so this function adds an Access service
// token. It only runs where the Access service token is set: today that is the Pages *preview*
// environment (the `staging` branch -> https://staging.rainscope.ca, which points at
// https://staging-app.rainscope.ca). Production has no token, so the route
// answers 404 there until we deliberately turn it on.
//
// Env (Cloudflare Pages -> rainscope -> Settings -> Variables, Preview):
//   APP_API_BASE              optional; defaults to https://staging-app.rainscope.ca
//   APP_ACCESS_CLIENT_ID      Access service token client id   (secret)
//   APP_ACCESS_CLIENT_SECRET  Access service token client secret (secret)

const HOP_BY_HOP = ["host", "cookie", "authorization", "cf-connecting-ip", "x-forwarded-for", "x-real-ip"];

const DEFAULT_APP_API_BASE = "https://staging-app.rainscope.ca";

export async function onRequest({ request, env, params }) {
  // Off unless this environment is set up for the app (Access token on staging, API key on production).
  const hasToken = env.APP_ACCESS_CLIENT_ID && env.APP_ACCESS_CLIENT_SECRET;
  if (!hasToken && !env.APP_WEBSITE_API_KEY) {
    return new Response("Not found", { status: 404 });
  }
  const base = env.APP_API_BASE || DEFAULT_APP_API_BASE;

  const path = Array.isArray(params.path) ? params.path.join("/") : params.path || "";
  const incoming = new URL(request.url);
  const target = new URL("/api/" + path + incoming.search, base);
  // Photos: the app serves the full file, or an 800-wide copy with ?w=800. Pass on only that one value,
  // so a stray query can't break a picture or make extra cache entries.
  if (path.startsWith("website/photo/")) {
    target.search = incoming.searchParams.get("w") === "800" ? "?w=800" : "";
  }

  const headers = new Headers(request.headers);
  for (const h of HOP_BY_HOP) headers.delete(h);
  if (hasToken) {
    headers.set("CF-Access-Client-Id", env.APP_ACCESS_CLIENT_ID);
    headers.set("CF-Access-Client-Secret", env.APP_ACCESS_CLIENT_SECRET);
  }
  headers.set("X-Forwarded-Host", incoming.host);

  let upstream;
  try {
    upstream = await fetch(target.toString(), {
      method: request.method,
      headers,
      body: ["GET", "HEAD"].includes(request.method) ? undefined : request.body,
      redirect: "manual",
    });
  } catch (err) {
    return Response.json({ ok: false, error: "app_unreachable", detail: String(err) }, { status: 502 });
  }

  // Access answers a missing/invalid service token with a redirect to its login page.
  if (upstream.status >= 300 && upstream.status < 400) {
    return Response.json(
      { ok: false, error: "app_access_denied", status: upstream.status },
      { status: 502 }
    );
  }

  const out = new Headers(upstream.headers);
  out.delete("set-cookie");
  // Photos can be cached (the app sets a day; the full and ?w=800 copies are separate cache entries
  // because the query is part of the address); everything else is live data.
  if (!(path.startsWith("website/photo/") && upstream.ok)) out.set("Cache-Control", "no-store");
  return new Response(upstream.body, { status: upstream.status, headers: out });
}
