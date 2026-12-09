#!/bin/bash
# Run every 5 minutes: checks Discord for replies to the pending gear blog
# draft and to the weekly SEO audit report / fixes.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
[ -f "$HERE/state/pending.json" ] || [ -f "$HERE/state/seo/pending.json" ] || exit 0
if [ -f "$HERE/.env" ]; then set -a; . "$HERE/.env"; set +a; fi
mkdir -p "$HERE/logs"
cd "$HERE/.."
rc=0
if [ -f "$HERE/state/pending.json" ]; then
  "$HERE/.venv/bin/python" "$HERE/review.py" poll >>"$HERE/logs/gear-review.log" 2>&1 || rc=$?
fi
if [ -f "$HERE/state/seo/pending.json" ]; then
  "$HERE/.venv/bin/python" "$HERE/seo_audit.py" poll >>"$HERE/logs/seo-audit.log" 2>&1 || rc=$?
fi
exit $rc
