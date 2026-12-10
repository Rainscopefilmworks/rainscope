#!/bin/bash
# One-time setup on the always-on Linux box (Debian/Ubuntu or Arch, systemd). Run as the user that owns the repo clone, not root:
#   bash blog-pipeline/install-linux.sh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/.." && pwd)"
export PATH="$HOME/.local/bin:$PATH"

if [ "$(id -u)" = 0 ]; then
  echo "Run this as your normal user, not root (it uses sudo only for packages)."; exit 1
fi

echo "==> System packages"
if command -v pacman >/dev/null; then
  # Python, git, and the libraries Playwright's Chromium needs on Arch.
  sudo pacman -S --needed --noconfirm python git nss at-spi2-core libcups libdrm \
    libxkbcommon libxcomposite libxdamage libxrandr mesa pango cairo alsa-lib gtk3
elif command -v apt-get >/dev/null; then
  sudo apt-get update
  sudo apt-get install -y python3 python3-venv python3-pip git curl
else
  echo "Unknown distro: make sure python3 (with venv), git and Chromium's runtime libraries are installed."
fi

if grep -qm1 -ow avx /proc/cpuinfo; then :; else
  echo "WARNING: this CPU doesn't report AVX. Claude Code's native binary needs it and will crash"
  echo "with 'Illegal instruction'. Posts would fall back to the no-AI template writer."
fi

if ! command -v claude >/dev/null; then
  echo
  echo "Claude Code is not installed. Install it and sign in with your Claude subscription:"
  echo "  curl -fsSL https://claude.ai/install.sh | bash"
  echo "  claude        # log in once, then /exit"
  echo "Then rerun this script."
  exit 1
fi

echo "==> Python venv + crawl4AI"
python3 -m venv "$HERE/.venv"
"$HERE/.venv/bin/pip" install --upgrade pip
"$HERE/.venv/bin/pip" install -r "$HERE/requirements.txt"
"$HERE/.venv/bin/python" -m playwright install chromium
if command -v apt-get >/dev/null; then
  # Chromium's system libraries (Playwright knows the Debian/Ubuntu package names).
  sudo "$HERE/.venv/bin/python" -m playwright install-deps chromium
fi
"$HERE/.venv/bin/crawl4ai-setup" || true

echo "==> systemd user timers (blog Mondays 7:00, SEO audit Thursdays 7:00, Discord check every minute)"
UNIT_DIR="$HOME/.config/systemd/user"
mkdir -p "$UNIT_DIR" "$HERE/logs"
for f in gearblog.service gearblog.timer gearblog-review.service gearblog-review.timer \
         seoaudit.service seoaudit.timer; do
  sed "s#__REPO__#$REPO#g" "$HERE/systemd/$f" > "$UNIT_DIR/$f"
done
systemctl --user daemon-reload
systemctl --user enable --now gearblog.timer gearblog-review.timer seoaudit.timer
# Keep the user's timers running when nobody is logged in.
sudo loginctl enable-linger "$USER"

if [ ! -f "$HERE/.env" ]; then
  cp "$HERE/env.example" "$HERE/.env"
  chmod 600 "$HERE/.env"
  echo "Created $HERE/.env: add DISCORD_BOT_TOKEN and DISCORD_REVIEWER_IDS."
fi

echo
echo "Installed. Timers:"
systemctl --user list-timers 'gearblog*' 'seoaudit*' --no-pager || true
echo
echo "Preview a post without publishing:"
echo "  $HERE/.venv/bin/python $HERE/gear_blog.py --dry-run"
echo "Run the real weekly job now (posts the draft to Discord):"
echo "  systemctl --user start gearblog.service"
echo "Run the SEO audit now (posts the report to Discord):"
echo "  systemctl --user start seoaudit.service"
echo "Logs: $HERE/logs/gear-blog.log, gear-review.log and seo-audit.log"
