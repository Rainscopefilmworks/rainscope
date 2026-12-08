#!/bin/bash
# Weekly job, run by the systemd timer (Linux) or launchd (Mac).
#   1. Update the repo from origin/main
#   2. Generate this week's post (crawl4AI + Claude Code)
#   3. Commit and push it, which makes Cloudflare Pages rebuild rainscope.ca
#
# Settings (optional) go in blog-pipeline/.env, for example:
#   PUBLISH_MODE=discord  # discord = push a draft branch and ask for approval in Discord
#                         # main = publish straight to the site
#                         # branch = push a gear-blog/<date> branch, no Discord
#   RS_CLAUDE_MODEL=opus  # model alias passed to `claude --model`
#   RS_WRITER=auto        # auto | claude | template
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/.." && pwd)"
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"

if [ -f "$HERE/.env" ]; then
  set -a; . "$HERE/.env"; set +a
fi
PUBLISH_MODE="${PUBLISH_MODE:-discord}"
LOG_DIR="$HERE/logs"
mkdir -p "$LOG_DIR"
exec >>"$LOG_DIR/gear-blog.log" 2>&1
echo "===== $(date) ====="

cd "$REPO"
# A fresh server has no git identity, and the commit below would fail (exit 128).
git config user.email >/dev/null || git config user.email "gear-blog@rainscope.ca"
git config user.name >/dev/null || git config user.name "Rainscope Gear Blog"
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

# If a later step fails, undo only what this run created: unstage this week's
# draft, move it out of blog/posts (kept in state/ for inspection) and return
# to main, so next week starts clean. Nothing else in the tree is touched.
cleanup_failed_run() {
  rc=$?
  [ $rc -eq 0 ] && return
  echo "Failed (exit $rc); cleaning up this run's draft."
  git reset -q -- "$POST" 2>/dev/null || true
  mkdir -p "$HERE/state"
  [ -f "$POST" ] && mv "$POST" "$HERE/state/failed-$(basename "$POST")"
  git checkout -q main 2>/dev/null || true
}
trap cleanup_failed_run EXIT

if [ "$PUBLISH_MODE" = "branch" ] || [ "$PUBLISH_MODE" = "discord" ]; then
  BRANCH="gear-blog/$DATE"
  git checkout -B "$BRANCH"
  git add "$POST"
  git commit -m "Gear blog draft: trending gear for $DATE"
  git push -u origin "$BRANCH"
  if [ "$PUBLISH_MODE" = "discord" ]; then
    "$HERE/.venv/bin/python" "$HERE/review.py" announce || { git checkout main; exit 1; }
  fi
  git checkout main
  echo "Pushed $BRANCH for review."
else
  git add "$POST"
  git commit -m "Gear blog: trending gear for $DATE"
  git push origin main
  echo "Published $POST"
fi
