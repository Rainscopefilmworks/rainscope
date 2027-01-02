#!/usr/bin/env python3
"""
Discord review step for the weekly gear blog.

  review.py announce   Post the draft (already pushed to its gear-blog/<date>
                       branch) to Discord with its Cloudflare preview link.
  review.py poll       Read ✅ / ❌ reactions and replies to the bot's preview messages and act:
                         approve / publish / ship   -> publish to main
                         skip / cancel / reject     -> drop the draft
                         anything else              -> Claude revises the post
                                                       and a new preview is posted
                       Run every few minutes by launchd; exits quickly when
                       nothing is pending.
  review.py status     Show the pending review, if any.

Only the Discord REST API is used (no always-on bot process). Settings come from
the environment (blog-pipeline/.env via run-review.sh / run-weekly.sh):
  DISCORD_BOT_TOKEN       bot token (required)
  DISCORD_CHANNEL_ID      channel to post drafts in (required)
  DISCORD_REVIEWER_IDS    comma-separated Discord user ids allowed to review
                          (recommended; if empty, anyone in the channel can)
  RS_PAGES_PREVIEW_DOMAIN default rainscope.pages.dev
"""

from __future__ import annotations

import fcntl
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

from gear_blog import money

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
STATE = HERE / "state"
PENDING = STATE / "pending.json"
API = os.environ.get("RS_DISCORD_API", "https://discord.com/api/v10")

APPROVE = {"approve", "approved", "publish", "ship", "ship it", "lgtm", "yes", "go", "post it"}
SKIP = {"skip", "cancel", "reject", "no", "drop", "kill"}


def log(msg: str) -> None:
    print(f"[gear-review {time.strftime('%H:%M:%S')}] {msg}", file=sys.stderr, flush=True)


# ---------------------------------------------------------------- Discord

def discord(method: str, path: str, body: dict | None = None):
    token = os.environ["DISCORD_BOT_TOKEN"]
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(
        API + path, data=data, method=method,
        headers={
            "Authorization": f"Bot {token}",
            "Content-Type": "application/json",
            "User-Agent": "DiscordBot (https://rainscope.ca, 1.0)",
        },
    )
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=30) as res:
                raw = res.read()
                return json.loads(raw) if raw else None
        except urllib.error.HTTPError as e:
            if e.code == 429 and attempt < 3:
                retry = json.loads(e.read() or b"{}").get("retry_after", 2)
                time.sleep(float(retry) + 0.5)
                continue
            raise RuntimeError(f"Discord {method} {path} -> {e.code}: {e.read()[:500]!r}") from None


NUMBERS = ["1\ufe0f\u20e3", "2\ufe0f\u20e3", "3\ufe0f\u20e3", "4\ufe0f\u20e3", "5\ufe0f\u20e3",
           "6\ufe0f\u20e3", "7\ufe0f\u20e3", "8\ufe0f\u20e3", "9\ufe0f\u20e3", "\U0001f51f"]
OK, NO, UNDO = "\u2705", "\u274c", "\u21a9\ufe0f"


def add_reactions(msg_id: str, emojis: list[str]) -> None:
    """Pre-add the bot's own buttons (needs Add Reactions + Read Message History; no intents)."""
    for e in emojis:
        try:
            discord("PUT", f"/channels/{channel()}/messages/{msg_id}/reactions/{urllib.parse.quote(e)}/@me")
        except RuntimeError as ex:
            log(f"couldn't add reaction {e}: {ex}")
            return
        time.sleep(0.4)


def reactors(msg_id: str, emoji: str) -> list[dict]:
    try:
        return discord("GET", f"/channels/{channel()}/messages/{msg_id}/reactions/"
                              f"{urllib.parse.quote(emoji)}?limit=100") or []
    except RuntimeError:
        return []


def reacted(msg_id: str, emoji: str) -> bool:
    """True when an allowed reviewer (not a bot) has this reaction on the message."""
    return any(is_reviewer(u) for u in reactors(msg_id, emoji))


def channel() -> str:
    return os.environ["DISCORD_CHANNEL_ID"]


def send(content: str, embed: dict | None = None, reply_to: str | None = None) -> dict:
    body: dict = {"content": content[:1990], "allowed_mentions": {"parse": []}}
    if embed:
        body["embeds"] = [embed]
    if reply_to:
        body["message_reference"] = {"message_id": reply_to, "fail_if_not_exists": False}
    return discord("POST", f"/channels/{channel()}/messages", body)


# ---------------------------------------------------------------- git

def git(*args: str, check: bool = True) -> str:
    proc = subprocess.run(["git", *args], cwd=REPO, capture_output=True, text=True)
    if check and proc.returncode != 0:
        raise RuntimeError(f"git {' '.join(args)} failed: {proc.stderr.strip()}")
    return proc.stdout.strip()


def preview_url(branch: str, permalink: str) -> str:
    domain = os.environ.get("RS_PAGES_PREVIEW_DOMAIN", "rainscope.pages.dev")
    alias = re.sub(r"[^a-z0-9]+", "-", branch.lower()).strip("-")[:28].strip("-")
    return f"https://{alias}.{domain}{permalink}"


def front_matter(text: str) -> dict:
    fm = {}
    m = re.match(r"---\n(.*?)\n---\n", text, re.S)
    for line in (m.group(1) if m else "").splitlines():
        if ":" in line and not line.startswith(" "):
            k, v = line.split(":", 1)
            v = v.strip()
            try:
                fm[k] = json.loads(v)
            except ValueError:
                fm[k] = v
    return fm


# ---------------------------------------------------------------- state

def load_pending() -> dict | None:
    return json.loads(PENDING.read_text()) if PENDING.exists() else None


def save_pending(p: dict | None) -> None:
    STATE.mkdir(parents=True, exist_ok=True)
    if p is None:
        PENDING.unlink(missing_ok=True)
    else:
        PENDING.write_text(json.dumps(p, indent=1))


class Lock:
    def __enter__(self):
        STATE.mkdir(parents=True, exist_ok=True)
        self.f = open(STATE / "lock", "w")
        fcntl.flock(self.f, fcntl.LOCK_EX)
        return self

    def __exit__(self, *exc):
        fcntl.flock(self.f, fcntl.LOCK_UN)
        self.f.close()


# ---------------------------------------------------------------- actions

def post_preview(p: dict, note: str, reply_to: str | None = None) -> str:
    fm = front_matter(git("show", f"{p['branch']}:{p['post_path']}"))
    url = preview_url(p["branch"], fm.get("permalink", "/blog/"))
    p["preview_url"] = url
    picks = "\n".join(
        f"• **{g['name']}** (like {g['trend']})" + (f", {money(g['price'])}/day" if g.get("price") else "")
        for g in (fm.get("gear") or [])
    )
    embed = {
        "title": str(fm.get("title", "Weekly gear post"))[:256],
        "url": url,
        "description": (str(fm.get("description", "")) + "\n\n**Rental picks**\n" + picks)[:4000],
        "footer": {"text": f"Draft for {p['date']} · branch {p['branch']} · revision {p.get('revision', 0)}"},
    }
    src = p.get("sources") or {}
    src_line = ""
    if src.get("total"):
        src_line = f"Sources: {src['ok']}/{src['total']} crawled well"
        if src.get("weak"):
            src_line += f" (weak: {', '.join(src['weak'])})"
        src_line += "\n"
    content = (
        f"{note}\nPreview (ready ~2 min after this message): {url}\n{src_line}"
        "Tap ✅ to publish or ❌ to drop it, or reply **approve** / **skip** / what to change."
    )
    msg = send(content, embed, reply_to)
    p.setdefault("bot_message_ids", []).append(msg["id"])
    p["last_seen_id"] = msg["id"]
    add_reactions(msg["id"], [OK, NO])
    return msg["id"]


def announce() -> int:
    meta = json.loads((STATE / "meta.json").read_text())
    branch = git("rev-parse", "--abbrev-ref", "HEAD")
    if not branch.startswith("gear-blog/"):
        raise SystemExit(f"expected to be on a gear-blog/<date> branch, on {branch}")
    with Lock():
        old = load_pending()
        if old and old.get("branch") != branch:
            git("push", "origin", "--delete", old["branch"], check=False)
            git("branch", "-D", old["branch"], check=False)
            send(f"Last week's draft ({old['branch']}) was never approved, so I've dropped it.")
        p = {"date": meta["date"], "branch": branch, "post_path": meta["path"], "revision": 0,
             "sources": meta.get("sources")}
        post_preview(p, f"📝 New weekly gear blog draft for {meta['date']}.")
        save_pending(p)
    log(f"announced {branch}")
    return 0


def is_reviewer(author: dict) -> bool:
    if author.get("bot"):
        return False
    allowed = {x.strip() for x in os.environ.get("DISCORD_REVIEWER_IDS", "").split(",") if x.strip()}
    return not allowed or author.get("id") in allowed


def publish(p: dict, reply_to: str) -> None:
    git("fetch", "origin", "main")
    git("checkout", "main")
    git("pull", "--ff-only", "origin", "main")
    git("checkout", p["branch"], "--", p["post_path"])
    git("add", p["post_path"])
    git("commit", "-m", f"Gear blog: trending gear for {p['date']}")
    git("push", "origin", "main")
    git("push", "origin", "--delete", p["branch"], check=False)
    git("branch", "-D", p["branch"], check=False)
    permalink = front_matter((REPO / p["post_path"]).read_text(encoding="utf-8")).get("permalink", "/blog/")
    site = os.environ.get("RS_SITE_ORIGIN", "https://rainscope.ca")
    send(f"✅ Published. Live in a couple of minutes: {site}{permalink}", reply_to=reply_to)


def drop(p: dict, reply_to: str) -> None:
    git("checkout", "main", check=False)
    git("push", "origin", "--delete", p["branch"], check=False)
    git("branch", "-D", p["branch"], check=False)
    send("🗑️ Skipped. This week's draft was dropped.", reply_to=reply_to)


def revise(p: dict, feedback: str, reply_to: str) -> None:
    send("✏️ Got it, revising…", reply_to=reply_to)
    git("checkout", p["branch"])
    proc = subprocess.run(
        [sys.executable, str(HERE / "gear_blog.py"), "--revise", feedback],
        cwd=REPO, capture_output=True, text=True,
    )
    sys.stderr.write(proc.stderr)
    if proc.returncode != 0:
        git("checkout", "--", p["post_path"], check=False)
        git("checkout", "main", check=False)
        send("⚠️ The revision failed, so the previous draft still stands. "
             "Try rewording, or reply approve/skip.", reply_to=reply_to)
        return
    git("add", p["post_path"])
    git("commit", "-m", f"Gear blog draft {p['date']}: revision {p.get('revision', 0) + 1}")
    git("push", "origin", p["branch"])
    git("checkout", "main")
    p["revision"] = p.get("revision", 0) + 1
    post_preview(p, f"Revision {p['revision']} is ready.", reply_to=reply_to)


def poll() -> int:
    with Lock():
        p = load_pending()
        if not p:
            return 0
        latest = p["bot_message_ids"][-1]
        if reacted(latest, OK):
            publish(p, latest)
            save_pending(None)
            return 0
        if reacted(latest, NO):
            drop(p, latest)
            save_pending(None)
            return 0
        msgs = discord("GET", f"/channels/{channel()}/messages?after={p['last_seen_id']}&limit=100") or []
        msgs.sort(key=lambda m: int(m["id"]))
        for m in msgs:
            # Record progress first so a crash never replays the same reply.
            p["last_seen_id"] = m["id"]
            save_pending(p)
            ref = (m.get("message_reference") or {}).get("message_id")
            if ref not in p.get("bot_message_ids", []) or not is_reviewer(m.get("author") or {}):
                continue
            text = (m.get("content") or "").strip()
            word = re.sub(r"[^a-z ]", "", text.lower()).strip()
            log(f"reply from {m['author'].get('username')}: {text[:80]!r}")
            if not text:
                send("I couldn't read that reply. Make sure the bot has Message Content Intent turned on.",
                     reply_to=m["id"])
            elif word in APPROVE:
                publish(p, m["id"])
                save_pending(None)
                return 0
            elif word in SKIP:
                drop(p, m["id"])
                save_pending(None)
                return 0
            else:
                revise(p, text, m["id"])
            save_pending(p)
        save_pending(p)
    return 0


def status() -> int:
    p = load_pending()
    print(json.dumps(p, indent=1) if p else "No draft waiting for review.")
    return 0


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "poll"
    sys.exit({"announce": announce, "poll": poll, "status": status}.get(cmd, poll)())
