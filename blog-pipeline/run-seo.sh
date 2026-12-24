#!/bin/bash
# Weekly SEO audit, run by the seoaudit systemd timer: crawls rainscope.ca,
# has Claude rank the problems, and posts the report to Discord.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
if [ -f "$HERE/.env" ]; then set -a; . "$HERE/.env"; set +a; fi
mkdir -p "$HERE/logs"
exec >>"$HERE/logs/seo-audit.log" 2>&1
echo "===== $(date) ====="
cd "$HERE/.."
# Claude reads the repo to say which file causes each problem, so keep it current
# (only when the checkout is on a clean main; the blog job may be mid-flight otherwise).
if [ "$(git rev-parse --abbrev-ref HEAD)" = main ] && [ -z "$(git status --porcelain --untracked-files=no)" ]; then
  git pull -q --ff-only origin main || true
fi
"$HERE/.venv/bin/python" "$HERE/seo_audit.py" audit
# Google rank check against competitors (skipped unless SERPAPI_KEY is set in .env)
"$HERE/.venv/bin/python" "$HERE/rankings.py" || echo "rank check failed"
