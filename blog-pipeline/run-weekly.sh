#!/bin/bash
# Weekly job run by launchd on the Mac mini.
#   1. Update the repo from origin/main
#   2. Generate this week's post (crawl4AI + Claude Code)
#   3. Commit and push it, which makes Cloudflare Pages rebuild rainscope.ca
#
# Settings (optional) go in blog-pipeline/.env, for example:
#   PUBLISH_MODE=main     # main = publish straight to the site (default)
#                         # branch = push a gear-blog/<date> branch for review instead
#   RS_CLAUDE_MODEL=opus  # model alias passed to `claude --model`
#   RS_WRITER=auto        # auto | claude | template
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/.." && pwd)"
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"

if [ -f "$HERE/.env" ]; then
  set -a; . "$HERE/.env"; set +a
fi
PUBLISH_MODE="${PUBLISH_MODE:-main}"
LOG_DIR="$HERE/logs"
mkdir -p "$LOG_DIR"
exec >>"$LOG_DIR/gear-blog.log" 2>&1
echo "===== $(date) ====="

cd "$REPO"
if [ -n "$(git status --porcelain -- blog/posts)" ]; then
  echo "blog/posts has uncommitted changes; refusing to run."; exit 1
fi
git fetch origin main
git checkout main
git pull --ff-only origin main

DATE="$(date +%Y-%m-%d)"
POST="$("$HERE/.venv/bin/python" "$HERE/gear_blog.py" --date "$DATE")"
if [ -z "$POST" ] || [ ! -f "$POST" ]; then
  echo "No new post written."; exit 0
fi

if [ "$PUBLISH_MODE" = "branch" ]; then
  BRANCH="gear-blog/$DATE"
  git checkout -B "$BRANCH"
  git add "$POST"
  git commit -m "Gear blog: trending gear for $DATE"
  git push -u origin "$BRANCH"
  git checkout main
  echo "Pushed $BRANCH for review."
else
  git add "$POST"
  git commit -m "Gear blog: trending gear for $DATE"
  git push origin main
  echo "Published $POST"
fi
