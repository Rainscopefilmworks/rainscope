#!/bin/bash
# One-time setup on the Mac mini. Run from anywhere inside the repo clone:
#   bash blog-pipeline/install-macmini.sh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/.." && pwd)"
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

echo "==> Checking tools"
command -v python3 >/dev/null || { echo "python3 missing: brew install python"; exit 1; }
command -v git >/dev/null || { echo "git missing: xcode-select --install"; exit 1; }
if ! command -v claude >/dev/null; then
  echo "Claude Code missing. Install it with:  curl -fsSL https://claude.ai/install.sh | bash"
  echo "then run 'claude' once and sign in with your Claude subscription."
  exit 1
fi

echo "==> Python venv + crawl4AI"
python3 -m venv "$HERE/.venv"
"$HERE/.venv/bin/pip" install --upgrade pip
"$HERE/.venv/bin/pip" install -r "$HERE/requirements.txt"
"$HERE/.venv/bin/crawl4ai-setup"

echo "==> launchd job (Mondays 7:00 AM)"
mkdir -p "$HERE/logs" "$HOME/Library/LaunchAgents"
PLIST="$HOME/Library/LaunchAgents/ca.rainscope.gearblog.plist"
sed "s#__REPO__#$REPO#g" "$HERE/launchd/ca.rainscope.gearblog.plist" > "$PLIST"
launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"

echo
echo "Installed. Test a run without publishing:"
echo "  $HERE/.venv/bin/python $HERE/gear_blog.py --dry-run"
echo "Trigger the real weekly job now:"
echo "  launchctl kickstart -k gui/$(id -u)/ca.rainscope.gearblog"
echo "Logs: $HERE/logs/gear-blog.log"
