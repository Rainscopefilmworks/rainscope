import { DEFAULT_APP_API_BASE } from "../../../lib/rentals-data.js";

// Log in on the website (rentals header pop-up): email, then a 6-digit code.
//   GET  /api/account/me       -> app GET  /api/website/account/me
//   POST /api/account/code     -> app POST /api/website/account/code    { email }
//   POST /api/account/verify   -> app POST /api/website/account/verify  { email, code }
//   POST /api/account/logout   -> app POST /api/website/account/logout
// Same-origin only. The app key and Access token stay here. The visitor's session cookie
// (rs_client / rs_client_stg, set by the app for rainscope.ca) is passed to the app, and the
// app's Set-Cookie is passed back, so the same login works here and on the account page.
const ACTIONS = { me: "GET", code: "POST", verify: "POST", logout: "POST" };
const MAX_BODY = 4096;

export async function onRequest({ request, env, params }) {
  const method = ACTIONS[params.action];
  if (!method || request.method !== method) return new Response("Not found", { status: 404 });
  if (!env.APP_WEBSITE_API_KEY) return Response.json({ ok: false, off: true }, { status: 503 });
  const origin = request.headers.get("origin");
  if (method === "POST" && origin && origin !== new URL(request.url).origin) return new Response("Forbidden", { status: 403 });

  const visitorCookie = (request.headers.get("cookie") || "")
    .split(";").map((c) => c.trim()).filter((c) => /^rs_client(_stg)?=/.test(c)).join("; ");
  const headers = {
    "X-API-Key": env.APP_WEBSITE_API_KEY,
    "X-End-User-IP": request.headers.get("CF-Connecting-IP") || "",
    "X-Visitor-Cookie": visitorCookie,
    Accept: "application/json",
  };
  if (env.APP_ACCESS_CLIENT_ID && env.APP_ACCESS_CLIENT_SECRET) {
    headers["CF-Access-Client-Id"] = env.APP_ACCESS_CLIENT_ID;
    headers["CF-Access-Client-Secret"] = env.APP_ACCESS_CLIENT_SECRET;
  }
  let body;
  if (method === "POST") {
    body = await request.text();
    if (body.length > MAX_BODY) return Response.json({ ok: false, error: "That request is too large." }, { status: 413 });
    headers["Content-Type"] = "application/json";
  }
  const base = env.APP_API_BASE || DEFAULT_APP_API_BASE;
  let res;
  try {
    res = await fetch(new URL("/api/website/account/" + params.action, base).toString(), { method, headers, body, redirect: "manual" });
  } catch {
    return Response.json({ ok: false, error: "We couldn't reach the login service. Try again in a minute." }, { status: 502 });
  }
  const type = res.headers.get("content-type") || "";
  if (!type.includes("json")) return Response.json({ ok: false, error: "We couldn't reach the login service. Try again in a minute." }, { status: 502 });
  const out = new Headers({ "Content-Type": "application/json", "Cache-Control": "no-store" });
  for (const c of res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get("set-cookie")].filter(Boolean)) {
    if (/^rs_client(_stg)?=/.test(c)) out.append("Set-Cookie", c);
  }
  return new Response(res.body, { status: res.status, headers: out });
}
