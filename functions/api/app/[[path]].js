// Same-origin proxy from the website to the Rainscope app's API on RS-server.
//
//   https://<site>/api/app/<path>  ->  ${APP_API_BASE}/api/<path>
//
// The app sits behind Cloudflare Access, so this function adds an Access service
// token. It only runs where APP_API_BASE is set: today that is the Pages *preview*
// environment (the `staging` branch -> https://staging.rainscope.ca, which points at
// https://staging-app.rainscope.ca). Production has no APP_API_BASE, so the route
// answers 404 there until we deliberately turn it on.
//
// Env (Cloudflare Pages -> rainscope -> Settings -> Variables, Preview):
//   APP_API_BASE              e.g. https://staging-app.rainscope.ca
//   APP_ACCESS_CLIENT_ID      Access service token client id   (secret)
//   APP_ACCESS_CLIENT_SECRET  Access service token client secret (secret)

const HOP_BY_HOP = ["host", "cookie", "authorization", "cf-connecting-ip", "x-forwarded-for", "x-real-ip"];

export async function onRequest({ request, env, params }) {
  if (!env.APP_API_BASE) {
    return new Response("Not found", { status: 404 });
  }

  const path = Array.isArray(params.path) ? params.path.join("/") : params.path || "";
  const incoming = new URL(request.url);
  const target = new URL("/api/" + path + incoming.search, env.APP_API_BASE);

  const headers = new Headers(request.headers);
  for (const h of HOP_BY_HOP) headers.delete(h);
  if (env.APP_ACCESS_CLIENT_ID && env.APP_ACCESS_CLIENT_SECRET) {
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
  out.set("Cache-Control", "no-store");
  return new Response(upstream.body, { status: upstream.status, headers: out });
}
