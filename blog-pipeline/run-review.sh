#!/bin/bash
# Run by launchd every 5 minutes: checks Discord for replies to the pending draft.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
[ -f "$HERE/state/pending.json" ] || exit 0
if [ -f "$HERE/.env" ]; then set -a; . "$HERE/.env"; set +a; fi
mkdir -p "$HERE/logs"
exec >>"$HERE/logs/gear-review.log" 2>&1
cd "$HERE/.."
"$HERE/.venv/bin/python" "$HERE/review.py" poll
