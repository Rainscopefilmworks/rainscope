# Weekly trending-gear blog

Every Monday at 7:00 AM the Mac mini:

1. crawls the gear news sites in `sources.json` with [crawl4AI](https://github.com/unclecode/crawl4ai),
2. loads the live rental inventory from the Square catalog proxy (same feed as `/rentals/`),
3. asks Claude, through the Claude Code CLI signed in with the Rainscope Claude subscription (no API key), to pick 4 to 5 trending film / live-AV items and match each to gear we rent,
4. writes `blog/posts/<date>-<slug>.md`, commits it and pushes to `main`, which makes Cloudflare Pages rebuild rainscope.ca.

Each post lives at `/blog/<slug>/` and every gear mention links to `/rentals/?q=<item name>`, which opens the rentals page already filtered to that item. Posts carry `BlogPosting`, `ItemList` and `BreadcrumbList` structured data and appear in `sitemap.xml`.

If Claude Code is unavailable, a no-AI template writer (brand mentions in headlines matched to inventory) publishes instead, so a week is never skipped.

## One-time setup on the Mac mini

1. Install Claude Code and sign in with the subscription:
   `curl -fsSL https://claude.ai/install.sh | bash`, then run `claude` once and log in.
2. Clone the repo with push access to `main` (SSH key or `gh auth login`), e.g. `~/rainscope`.
3. Run `bash blog-pipeline/install-macmini.sh`. It creates a Python venv, installs crawl4AI and its browser, and registers the launchd job `ca.rainscope.gearblog`.
4. Keep the Mac mini logged in to that user account (the job is a LaunchAgent, so it needs the user session for the Claude Code login in Keychain). If the login doesn't work from launchd, run `claude setup-token` and put `CLAUDE_CODE_OAUTH_TOKEN=...` in `blog-pipeline/.env`.

## Everyday use

- Preview without publishing: `blog-pipeline/.venv/bin/python blog-pipeline/gear_blog.py --dry-run`
- Run the real job now: `launchctl kickstart -k gui/$(id -u)/ca.rainscope.gearblog`
- Logs: `blog-pipeline/logs/gear-blog.log`
- Change the sites crawled: edit `sources.json`.
- Change the schedule: edit `launchd/ca.rainscope.gearblog.plist`, then rerun the installer.
- Delete or edit a post: change or remove its file in `blog/posts/` and push.

Optional settings in `blog-pipeline/.env`:

| Setting | Default | Meaning |
|---|---|---|
| `PUBLISH_MODE` | `main` | `branch` pushes `gear-blog/<date>` for review instead of publishing |
| `RS_WRITER` | `auto` | `claude`, `template`, or `auto` (Claude, falling back to template) |
| `RS_CLAUDE_MODEL` | Claude Code default | model alias passed to `claude --model` |
