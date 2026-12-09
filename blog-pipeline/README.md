# Weekly trending-gear blog

Every Monday at 7:00 AM the always-on Linux server (or a Mac, see below):

1. crawls the gear news sites in `sources.json` with [crawl4AI](https://github.com/unclecode/crawl4ai),
2. loads the live rental inventory from the Square catalog proxy (same feed as `/rentals/`),
3. asks Claude, through the Claude Code CLI signed in with the Rainscope Claude subscription (no API key), to pick 4 to 5 trending film / live-AV items and match each to gear we rent,
4. writes `blog/posts/<date>-<slug>.md` and pushes it to a `gear-blog/<date>` draft branch (Cloudflare builds a preview of it),
5. posts the draft and its preview link to Discord. Reply to that message:
   - **approve** publishes it to `main`, which rebuilds rainscope.ca,
   - **skip** drops it,
   - anything else (e.g. "shorter title, swap the ATEM for the Roland V-8HD") is sent to Claude, which revises the draft and posts a new preview.

Nothing goes live until someone approves. A draft that's never approved is dropped when the next week's draft arrives.

Each post lives at `/blog/<slug>/` and every gear mention links to `/rentals/?q=<item name>`, which opens the rentals page already filtered to that item. Posts carry `BlogPosting`, `ItemList` and `BreadcrumbList` structured data and appear in `sitemap.xml`.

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

Reply to the report:

- **fix**: Claude makes all the **repo** fixes on an `seo-fix/<date>` branch and posts the Cloudflare preview plus a GitHub diff link,
- **fix 1 3**: only those numbered fixes,
- **fix** followed by words (e.g. "fix, but keep the home page title as is"): all repo fixes with your instructions,
- **skip**: dismiss this week's report.

Then reply to the fixes message with **approve** to merge them to `main` (the site rebuilds), **skip** to drop them, or anything else to have Claude revise. Claude can't touch `_data/*.json` (generated from Sanity), `blog-pipeline/`, `worker/`, `studio/` or `.env` files; edits there are reverted, and Sanity text changes are listed under "Still manual" with the exact new copy. If Claude Code fails, the raw findings are posted instead.

- Run it now: `systemctl --user start seoaudit.service`
- Preview without posting: `blog-pipeline/.venv/bin/python blog-pipeline/seo_audit.py audit --dry-run`
- What's waiting for a reply: `blog-pipeline/.venv/bin/python blog-pipeline/seo_audit.py status`
- Log: `blog-pipeline/logs/seo-audit.log`; reports are kept in `blog-pipeline/state/seo/<date>.md`
- Change the day: edit `systemd/seoaudit.timer`, then rerun `install-linux.sh`.

Replies are picked up by the same 5-minute `gearblog-review.timer`. The audit is Linux (systemd) only for now.

## Everyday use

- Preview without publishing: `blog-pipeline/.venv/bin/python blog-pipeline/gear_blog.py --dry-run`
- Run the real job now: `systemctl --user start gearblog.service` (Mac: `launchctl kickstart -k gui/$(id -u)/ca.rainscope.gearblog`)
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
