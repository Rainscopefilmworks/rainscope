# Weekly trending-gear blog

Every Monday at 7:00 AM the Mac mini:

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

## One-time setup on the Mac mini

1. Install Claude Code and sign in with the subscription:
   `curl -fsSL https://claude.ai/install.sh | bash`, then run `claude` once and log in.
2. Clone the repo with push access to `main` (SSH key or `gh auth login`), e.g. `~/rainscope`.
3. Run `bash blog-pipeline/install-macmini.sh`. It creates a Python venv, installs crawl4AI and its browser, and registers the launchd jobs `ca.rainscope.gearblog` (weekly) and `ca.rainscope.gearblog-review` (checks Discord every 5 minutes), and creates `blog-pipeline/.env` from `env.example`.
4. Discord bot (one time). An existing bot works; it just needs steps 2 and 3:
   1. https://discord.com/developers/applications → **New Application** → **Bot** → **Reset Token** and copy it.
   2. On the same Bot page, turn on **Message Content Intent**.
   3. **OAuth2 → URL Generator**: scope `bot`; permissions **View Channel**, **Send Messages**, **Embed Links**, **Read Message History**. Open the URL and add the bot to your server.
   4. In Discord: **Settings → Advanced → Developer Mode** on. Right-click the review channel → **Copy Channel ID**; right-click yourself → **Copy User ID**.
   5. Put them in `blog-pipeline/.env` as `DISCORD_BOT_TOKEN`, `DISCORD_CHANNEL_ID`, `DISCORD_REVIEWER_IDS`.
5. Keep the Mac mini logged in to that user account (the job is a LaunchAgent, so it needs the user session for the Claude Code login in Keychain). If the login doesn't work from launchd, run `claude setup-token` and put `CLAUDE_CODE_OAUTH_TOKEN=...` in `blog-pipeline/.env`.

## Everyday use

- Preview without publishing: `blog-pipeline/.venv/bin/python blog-pipeline/gear_blog.py --dry-run`
- Run the real job now: `launchctl kickstart -k gui/$(id -u)/ca.rainscope.gearblog`
- See what's waiting for review: `blog-pipeline/.venv/bin/python blog-pipeline/review.py status`
- Logs: `blog-pipeline/logs/gear-blog.log` and `blog-pipeline/logs/gear-review.log`
- Change the sites crawled: edit `sources.json`.
- Change the schedule: edit `launchd/ca.rainscope.gearblog.plist`, then rerun the installer.
- Delete or edit a post: change or remove its file in `blog/posts/` and push.

Settings live in `blog-pipeline/.env` (template: `env.example`):

| Setting | Default | Meaning |
|---|---|---|
| `PUBLISH_MODE` | `discord` | `main` publishes without review; `branch` pushes the draft branch with no Discord message |
| `DISCORD_REVIEWER_IDS` | (anyone) | Discord user ids allowed to approve, skip or request changes |
| `RS_WRITER` | `auto` | `claude`, `template`, or `auto` (Claude, falling back to template) |
| `RS_CLAUDE_MODEL` | Claude Code default | model alias passed to `claude --model` |
