# Weekly trending-gear blog

Every Monday at 7:00 AM the always-on Linux server (or a Mac, see below):

1. crawls the gear news sites in `sources.json` with [crawl4AI](https://github.com/unclecode/crawl4ai),
2. loads the rental inventory from the live list on rainscope.ca (`/api/rentals/catalog`, the same list `/rentals/` shows). If it can't be read, it retries after 30 seconds, 2 minutes and 5 minutes, then posts a Discord alert and stops: nothing is written or published, and there is no fallback copy,
3. asks Claude, through the Claude Code CLI signed in with the Rainscope Claude subscription (no API key), to pick 4 to 5 trending film / live-AV items and match each to gear we rent,
4. writes `blog/posts/<date>-<slug>.md` and pushes it to a `gear-blog/<date>` draft branch (Cloudflare builds a preview of it),
5. posts the draft and its preview link to Discord. Reply to that message:
   - **approve** publishes it to `main`, which rebuilds rainscope.ca,
   - **skip** drops it,
   - anything else (e.g. "shorter title, swap the ATEM for the Roland V-8HD") is sent to Claude, which revises the draft and posts a new preview.

Nothing goes live until someone approves. A draft that's never approved is dropped when the next week's draft arrives.

Each post lives at `/blog/<slug>/` and every gear mention links to that item's own page, `/rentals/<department>/<item>/`. Posts carry `BlogPosting`, `ItemList` and `BreadcrumbList` structured data and appear in `sitemap.xml`.

If Claude Code is unavailable, a no-AI template writer (brand mentions in headlines matched to inventory) publishes instead, so a week is never skipped.

## One-time setup on the Linux server (Debian, Ubuntu or Arch)

1. Install Claude Code and sign in with the subscription:
   `curl -fsSL https://claude.ai/install.sh | bash`, then run `claude` once, log in, and `/exit`.
   The CPU must support AVX (`grep -m1 -ow avx /proc/cpuinfo` prints `avx`), or Claude Code crashes with `Illegal instruction`.
2. Clone the repo with push access to `main`, e.g. `git clone git@github.com:Rainscopefilmworks/rainscope.git ~/rainscope` (needs an SSH key added to GitHub, or `gh auth login`).
3. `bash ~/rainscope/blog-pipeline/install-linux.sh`. It installs Python, git and Chromium's libraries (apt or pacman), creates a Python venv with crawl4AI, installs the systemd user timers `gearblog.timer` (weekly) and `gearblog-review.timer` (Discord check every 5 minutes), enables lingering so they run with nobody logged in, and creates `blog-pipeline/.env` from `env.example`.
4. Discord bot (see below), then fill in `blog-pipeline/.env`.
5. Test: `~/rainscope/blog-pipeline/.venv/bin/python ~/rainscope/blog-pipeline/gear_blog.py --dry-run`

## Discord bot (one time)

An existing bot works; it just needs steps 2 and 3.

1. https://discord.com/developers/applications → **New Application** → **Bot** → **Reset Token** and copy it.
2. On the same Bot page, turn on **Message Content Intent**.
3. **OAuth2 → URL Generator**: scope `bot`; permissions **View Channel**, **Send Messages**, **Embed Links**, **Read Message History**. Open the URL and add the bot to your server (or give its role those permissions in the review channel).
4. In Discord: **Settings → Advanced → Developer Mode** on. Right-click the review channel → **Copy Channel ID**; right-click yourself → **Copy User ID**.
5. Put them in `blog-pipeline/.env` as `DISCORD_BOT_TOKEN`, `DISCORD_CHANNEL_ID`, `DISCORD_REVIEWER_IDS`.

## Setup on a Mac instead

Same steps, but run `bash blog-pipeline/install-macmini.sh`, which registers launchd jobs `ca.rainscope.gearblog` and `ca.rainscope.gearblog-review`. Keep the Mac logged in (the jobs are LaunchAgents and the Claude Code login lives in Keychain). If the login doesn't work from launchd, run `claude setup-token` and put `CLAUDE_CODE_OAUTH_TOKEN=...` in `blog-pipeline/.env`.

## Weekly SEO audit

Every Thursday at 7:00 AM the same server audits rainscope.ca itself:

1. reads `sitemap.xml` and renders every page with crawl4AI (headless Chromium, so client-rendered content like `/rentals/` counts),
2. checks each page: title and meta description (missing, length, duplicates), canonical, `noindex`, exactly one `<h1>` and heading order, images without `alt`, structured data (present and valid JSON-LD), Open Graph tags, thin content, mixed content, and links to each business line (`/rentals/`, `/filmworks/`, `/live/`),
3. checks the site: broken internal and external links, pages linked but missing from the sitemap, orphan pages (nothing links to them), `robots.txt`, and the `http://` and `www.` redirects,
4. asks Claude (same Claude Code login as the blog, read-only access to the repo) to rank the real problems, weighing Rentals, Filmworks and Live equally, and write up to 10 concrete fixes, each marked **repo** (fixable in code), **sanity** (edit in Sanity Studio) or **cloudflare**,
5. posts the ranked list to Discord in the review channel, with the full report attached as Markdown. The report also says how many findings are new or resolved since last week.

Approve it once and everything is applied. On the report message:

- tap ✅ (or reply **approve** / **fix**): Claude makes the **repo** fixes and checks the site still builds, Sanity copy edits are written and published, Cloudflare redirects are added, and the repo changes are merged to `main`. If any step fails, the earlier steps are rolled back and nothing is left half-applied.
- tap number reactions (1️⃣ 2️⃣ ...) first, then ✅ (or reply **fix 1 3**): only those items,
- **fix** followed by words (e.g. "fix, but keep the home page title as is"): everything, with your instructions for the repo changes,
- tap ❌ (or reply **skip**): dismiss this week's report.

The result message lists what changed. Tap ↩️ (or reply **undo**) on it within 3 days to revert all of it (git revert of the merge, previous Sanity text restored, Cloudflare rules deleted). Items Claude can't automate (anything but repo fixes, exact Sanity text edits, and redirects to rainscope.ca) are listed as "Still manual". Guard rails: Claude can't touch `_data/*.json`, `blog-pipeline/`, `worker/`, `studio/` or `.env` files; Sanity edits are limited to text fields on `page` and `siteSettings` documents; redirects are limited to rainscope.ca and rainscopefilmworks.com hosts pointing at https://rainscope.ca. If Claude Code fails, the raw findings are posted instead.

Reactions need no extra bot intents, only the channel permissions **Add Reactions** and **Read Message History**. The Sanity and Cloudflare steps need `SANITY_WRITE_TOKEN` and `CLOUDFLARE_API_TOKEN` in `.env` (see `env.example`); without them those items are listed as manual. For the pre-merge build check, run `npm ci` once in the repo on RS SERVER.

- Run it now: `systemctl --user start seoaudit.service`
- Preview without posting: `blog-pipeline/.venv/bin/python blog-pipeline/seo_audit.py audit --dry-run`
- What's waiting for a reply: `blog-pipeline/.venv/bin/python blog-pipeline/seo_audit.py status`
- Log: `blog-pipeline/logs/seo-audit.log`; reports are kept in `blog-pipeline/state/seo/<date>.md`
- Change the day: edit `systemd/seoaudit.timer`, then rerun `install-linux.sh`.

Reactions and replies are picked up by the `gearblog-review.timer` (every minute; it exits immediately when nothing is waiting). The gear blog drafts also take ✅ / ❌ reactions now. The audit is Linux (systemd) only for now.

## Everyday use

- Preview without publishing: `blog-pipeline/.venv/bin/python blog-pipeline/gear_blog.py --dry-run`
- Run the real job now: `systemctl --user start gearblog.service` (Mac: `launchctl kickstart -k gui/$(id -u)/ca.rainscope.gearblog`)
- If the live rental list can't be read, the Discord channel gets a message saying this week's post was not written. Run the job again once rainscope.ca's rental list is back. `--inventory-file` takes a saved copy of the live list's JSON for a test run.
- Check the timers: `systemctl --user list-timers 'gearblog*'`
- See what's waiting for review: `blog-pipeline/.venv/bin/python blog-pipeline/review.py status`
- Logs: `blog-pipeline/logs/gear-blog.log` and `blog-pipeline/logs/gear-review.log`
- Change the sites crawled: edit `sources.json`.
- Change the schedule: edit `systemd/gearblog.timer` (Mac: `launchd/ca.rainscope.gearblog.plist`), then rerun the installer.
- Delete or edit a post: change or remove its file in `blog/posts/` and push.

Settings live in `blog-pipeline/.env` (template: `env.example`):

| Setting | Default | Meaning |
|---|---|---|
| `PUBLISH_MODE` | `discord` | `main` publishes without review; `branch` pushes the draft branch with no Discord message |
| `DISCORD_REVIEWER_IDS` | (anyone) | Discord user ids allowed to approve, skip or request changes |
| `RS_WRITER` | `auto` | `claude`, `template`, or `auto` (Claude, falling back to template) |
| `RS_CLAUDE_MODEL` | Claude Code default | model alias passed to `claude --model` |
