# Rentals on AdamRMS: the `rainscope-rentals` Worker and the switch

The rentals page can book through **Square** (today) or **AdamRMS** (from go-live, 2026-12-15). Both versions are in
this repo; a build-time switch picks one. The plan and decisions are in the billing-stack repo
(`Rainscopefilmworks/rainscope-billing-stack`: `website-plan.md`, `go-live-plan.md` 3.7 and the go-live day steps).

| Piece | Where |
|---|---|
| Rentals API (catalog, availability, quote, order, photos), talking to n8n W5c/W5q/W5o | `rentals-worker/worker.js`, Worker **`rainscope-rentals`** on `rainscope.ca/api/rentals/*` (and its workers.dev address for previews) |
| AdamRMS rentals page and one page per item (`/rentals/<web address>/`) | `_includes/rentals-adam-page.njk`, `rentals-adam/`, `js/rentals-adam.js`, `css/rentals-adam.css` |
| The switch | `_data/rentals.js` + `.eleventy.js`: env `RENTALS_BACKEND` (`square` / `adam`) and `RENTALS_API_BASE` |
| Square page, shop and the Square proxy | unchanged: `rentals/index.html`, `shop/`, `worker/` |

With `RENTALS_BACKEND=adam` the build reads the catalog from the Worker (it **fails** if it can't, so Pages keeps the
last good deployment), builds the item pages and lists them in the sitemap, drops the shop page and the Shop nav
links, and redirects `/shop/` to `/rentals/` (`redirects.njk`). With `square` (the default) the output is the same as
before this change.

## Local testing (against the Mac Studio's test stack)
```bash
cp rentals-worker/.dev.vars.example rentals-worker/.dev.vars   # N8N_SECRET = IN_WEBHOOK_SECRET from rs-tools/.env.n8n
npm run rentals:dev          # Worker on http://localhost:8790 (test n8n on :5679, test R2 bucket)
npm run dev:adam             # site in AdamRMS mode on http://localhost:8085/rentals/
```
Tested 2026-11-26: 359-item catalog across origins, CORS only for allowed origins, Tue → Fri = 2 days, a Saturday
pickup refused, `assign` never reaches the browser, a booking from the page (project 000602), and the item page's
pill showing the booked unit. Square mode built identical to `main`.

## One-time setup (before go-live day)
1. **Turnstile:** Cloudflare → Turnstile → Add widget "rainscope.ca rentals", hostnames `rainscope.ca` and
   `rainscope.pages.dev`, Managed. Put the site key in `wrangler.jsonc` (`TURNSTILE_SITE_KEY`).
2. **Secrets:** `npx wrangler secret put N8N_SECRET --config rentals-worker/wrangler.jsonc` (production
   `IN_WEBHOOK_SECRET`) and `… TURNSTILE_SECRET …` (the widget's secret).
3. **Deploy the Worker:** `npm run rentals:deploy`. Until production n8n is built its routes just fail; the Square page
   doesn't call them.
4. **Pages variables** (Workers & Pages → rainscope → Settings → Variables and secrets):
   - Production: `RENTALS_BACKEND=square` (until the day).
   - Preview: `RENTALS_BACKEND=adam`, `RENTALS_API_BASE=https://rainscope-rentals.sweet-queen-15c3.workers.dev`.

## Go-live day
After `build.py --target prod` (n8n W5 is live) and the catalog is set up in AdamRMS:
1. `curl -s https://rainscope.ca/api/rentals/catalog | head -c 300` shows the production catalog.
2. Preview check: redeploy the `rentals-adamrms` branch (or any preview) and book once end to end on it.
3. Production: set `RENTALS_BACKEND=adam` (leave `RENTALS_API_BASE` empty) → Deployments → Retry the latest
   production deployment. Check `/rentals/`, an item page, and `/shop/` → `/rentals/`.

**Roll back:** set Production `RENTALS_BACKEND=square` and redeploy. The Square page and proxy never changed.

## Later
- **Rebuild when the catalog changes:** item pages are built at deploy time. Until there's a hook, publish anything in
  Sanity or retry the deployment after changing what's on the website in AdamRMS.
- **Retire Square:** once AdamRMS has run for a while, delete `rentals/index.html`, `shop/`, `js/rentals.js`,
  `js/shop.js`, `js/square-*.js`, `worker/` and the switch.
