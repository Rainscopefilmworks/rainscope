#!/usr/bin/env python3
"""
Weekly on-page SEO audit of rainscope.ca, with fixes on approval.

  audit   Crawl every page in sitemap.xml with crawl4AI, check on-page SEO
          (titles, descriptions, canonicals, headings, alt text, structured
          data, thin content, broken links, sitemap coverage, links to
          /rentals/), have Claude (Claude Code CLI, subscription login) rank
          the problems and suggest fixes, and post the report to Discord.
  poll    Check Discord (run every minute while a report is waiting):
            ✅ reaction / "approve" / "fix"   do everything: repo fixes are merged to
                                             main, Sanity copy is edited and published,
                                             Cloudflare redirects are added
            1️⃣ 2️⃣ ... then ✅ / "fix 1 3"      only those numbered items
            ❌ reaction / "skip"              dismiss this week's report
            ↩️ reaction / "undo"              (on the result message) revert it all
  status  Print what's waiting for a reply.

Usage:
  python seo_audit.py audit [--dry-run] [--no-claude] [--origin http://localhost:8080] [--limit 20]
  python seo_audit.py poll
"""

from __future__ import annotations

import argparse
import asyncio
import datetime as dt
import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from collections import Counter, defaultdict
from html.parser import HTMLParser
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import review  # noqa: E402  (Discord + git helpers shared with the blog review bot)
import seo_apply  # noqa: E402  (Sanity + Cloudflare changes)

REPO = HERE.parent
STATE = HERE / "state" / "seo"
PENDING = STATE / "pending.json"
WORKTREE = STATE / "worktree"
SITE = os.environ.get("RS_SITE_ORIGIN", "https://rainscope.ca").rstrip("/")
UA = "rainscope-seo-audit/1.0 (+https://rainscope.ca)"
CLAUDE_TIMEOUT = int(os.environ.get("RS_CLAUDE_TIMEOUT", "900"))
MAX_EXTERNAL = int(os.environ.get("RS_SEO_MAX_EXTERNAL", "150"))
THIN_WORDS = int(os.environ.get("RS_SEO_THIN_WORDS", "250"))

# Generated from Sanity at build time, or the pipeline itself: Claude must not edit these.
PROTECTED = re.compile(r"^(_data/.*\.json|blog-pipeline/|worker/|studio/|\.env|.*\.env$|wrangler\.jsonc|package(-lock)?\.json)")
SEV_RANK = {"error": 0, "warn": 1, "info": 2}


def log(msg: str) -> None:
    print(f"[seo-audit {time.strftime('%H:%M:%S')}] {msg}", file=sys.stderr, flush=True)


# ---------------------------------------------------------------- fetching

def http_get(url: str, method: str = "GET", timeout: int = 30) -> tuple[int, str, bytes, dict]:
    """Return (status, final_url, body, headers). status 0 = network error."""
    req = urllib.request.Request(url, method=method, headers={"User-Agent": UA, "Accept": "*/*"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            return res.status, res.geturl(), (res.read() if method == "GET" else b""), dict(res.headers)
    except urllib.error.HTTPError as e:
        return e.code, url, b"", dict(e.headers or {})
    except Exception as e:  # noqa: BLE001
        return 0, url, str(e).encode(), {}


def sitemap_urls(origin: str) -> list[str]:
    status, _, body, _ = http_get(f"{origin}/sitemap.xml")
    if status != 200:
        raise RuntimeError(f"sitemap.xml returned {status}")
    locs = re.findall(r"<loc>\s*([^<\s]+)\s*</loc>", body.decode("utf-8", "replace"))
    # Audit the given origin even if the sitemap names the production domain (local testing).
    return [origin + urllib.parse.urlsplit(u).path for u in locs]


# ---------------------------------------------------------------- parsing

class PageParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.title, self.lang, self.meta, self.links, self.imgs = None, None, {}, [], []
        self.headings: list[tuple[int, str]] = []
        self.canonical, self.jsonld, self.text = None, [], []
        self._in, self._buf, self._skip = None, [], 0

    def handle_starttag(self, tag, attrs):
        a = {k.lower(): (v or "") for k, v in attrs}
        if tag == "html":
            self.lang = a.get("lang")
        elif tag == "title":
            self._in, self._buf = "title", []
        elif tag == "meta":
            key = (a.get("name") or a.get("property") or "").lower()
            if key:
                self.meta[key] = a.get("content", "")
        elif tag == "link" and "canonical" in a.get("rel", "").lower().split():
            self.canonical = a.get("href")
        elif tag == "a" and a.get("href"):
            self.links.append(a["href"])
        elif tag == "img":
            self.imgs.append({"src": a.get("src", ""), "alt": a.get("alt") if "alt" in a else None})
        elif re.fullmatch(r"h[1-6]", tag):
            self._in, self._buf = tag, []
        elif tag == "script" and a.get("type", "").lower() == "application/ld+json":
            self._in, self._buf = "ld", []
        if tag in ("script", "style", "noscript", "template"):
            self._skip += 1

    def handle_endtag(self, tag):
        if tag in ("script", "style", "noscript", "template"):
            self._skip = max(0, self._skip - 1)
        if self._in == "title" and tag == "title":
            self.title = " ".join("".join(self._buf).split())
            self._in = None
        elif self._in and self._in.startswith("h") and tag == self._in:
            self.headings.append((int(tag[1]), " ".join("".join(self._buf).split())))
            self._in = None
        elif self._in == "ld" and tag == "script":
            self.jsonld.append("".join(self._buf))
            self._in = None

    def handle_data(self, data):
        if self._in:
            self._buf.append(data)
        if not self._skip and self._in != "title":
            self.text.append(data)


def ld_types(raw: list[str]) -> tuple[list[str], list[str]]:
    types, errors = [], []

    def walk(o):
        if isinstance(o, dict):
            t = o.get("@type")
            types.extend(t if isinstance(t, list) else [t] if t else [])
            for v in o.values():
                walk(v)
        elif isinstance(o, list):
            for v in o:
                walk(v)

    for block in raw:
        try:
            walk(json.loads(block))
        except ValueError as e:
            errors.append(str(e)[:120])
    return sorted(set(map(str, types))), errors


def norm_internal(href: str, base: str, origin: str) -> str | None:
    if href.startswith(("mailto:", "tel:", "javascript:", "#", "data:")):
        return None
    u = urllib.parse.urlsplit(urllib.parse.urljoin(base, href))
    if u.scheme not in ("http", "https"):
        return None
    host = u.netloc.lower().removeprefix("www.")
    if host in (urllib.parse.urlsplit(origin).netloc, "rainscope.ca"):
        return origin + (u.path or "/")
    return None


def analyze(url: str, html: str, status: int, origin: str) -> dict:
    p = PageParser()
    try:
        p.feed(html)
    except Exception as e:  # noqa: BLE001
        log(f"parse error on {url}: {e}")
    words = len(re.findall(r"[A-Za-z0-9][\w'’-]*", " ".join(p.text)))
    internal, external = set(), set()
    for h in p.links:
        n = norm_internal(h, url, origin)
        if n:
            internal.add(n)
        elif h.startswith(("http://", "https://", "//")):
            external.add(urllib.parse.urljoin(url, h).split("#")[0])
    types, ld_errors = ld_types(p.jsonld)
    return {
        "url": url, "path": urllib.parse.urlsplit(url).path, "status": status,
        "title": p.title, "description": p.meta.get("description"),
        "robots": p.meta.get("robots", ""), "viewport": "viewport" in p.meta,
        "canonical": p.canonical, "lang": p.lang,
        "og_title": p.meta.get("og:title"), "og_image": p.meta.get("og:image"),
        "h1": [t for lvl, t in p.headings if lvl == 1],
        "headings": p.headings[:40], "words": words,
        "imgs": len(p.imgs), "imgs_no_alt": [i["src"] for i in p.imgs if i["alt"] is None][:20],
        "jsonld_types": types, "jsonld_errors": ld_errors,
        "internal": sorted(internal), "external": sorted(external),
        "line_links": {k: any(k in h for h in p.links) for k in ("/rentals", "/filmworks", "/live")},
        "insecure": sorted({h for h in re.findall(r'(?:src|href)="(http://[^"]+)"', html)
                            if "localhost" not in h})[:10],
    }


# ---------------------------------------------------------------- crawling

async def crawl(urls: list[str]) -> dict[str, tuple[int, str]]:
    """Render every page in a headless browser (so client-rendered content counts)."""
    from crawl4ai import AsyncWebCrawler, BrowserConfig, CacheMode, CrawlerRunConfig

    cfg = CrawlerRunConfig(cache_mode=CacheMode.BYPASS, page_timeout=60000, wait_until="load",
                           delay_before_return_html=3.0, check_robots_txt=True)
    out = {}
    async with AsyncWebCrawler(config=BrowserConfig(headless=True, verbose=False, user_agent=UA)) as c:
        for r in await c.arun_many(urls, config=cfg):
            if r.success:
                out[r.url] = (r.status_code or 200, r.html or "")
            else:
                out[r.url] = (r.status_code or 0, "")
                log(f"crawl failed: {r.url} ({r.error_message})")
    return out


def check_links(urls: set[str], workers: int = 8) -> dict[str, int]:
    from concurrent.futures import ThreadPoolExecutor

    def one(u: str) -> int:
        s = http_get(u, "HEAD", 20)[0]
        if s in (0, 403, 405, 429, 501) or s >= 500:
            s = http_get(u, "GET", 30)[0]
        return s

    with ThreadPoolExecutor(workers) as ex:
        return dict(zip(urls, ex.map(one, urls)))


# ---------------------------------------------------------------- checks

def issue(sev: str, code: str, url: str, detail: str) -> dict:
    return {"sev": sev, "code": code, "url": url, "detail": detail}


def page_issues(pg: dict, origin: str) -> list[dict]:
    u, out = pg["path"], []
    if pg["status"] != 200:
        return [issue("error", "status", u, f"returned HTTP {pg['status']}")]
    t, d = pg["title"] or "", pg["description"] or ""
    if not t:
        out.append(issue("error", "title-missing", u, "no <title>"))
    elif not 25 <= len(t) <= 65:
        out.append(issue("warn", "title-length", u, f"title is {len(t)} chars (aim 30-60): {t!r}"))
    if not d:
        out.append(issue("error", "desc-missing", u, "no meta description"))
    elif not 70 <= len(d) <= 165:
        out.append(issue("warn", "desc-length", u, f"description is {len(d)} chars (aim 120-160)"))
    if "noindex" in pg["robots"].lower():
        out.append(issue("error", "noindex", u, "page in sitemap is marked noindex"))
    canon = pg["canonical"]
    if not canon:
        out.append(issue("warn", "canonical-missing", u, "no canonical link"))
    elif (lambda c, o: (c.scheme, c.netloc.lower(), c.path.rstrip("/")) != (o.scheme, o.netloc.lower(), u.rstrip("/")))(
            urllib.parse.urlsplit(urllib.parse.urljoin(pg["url"], canon)), urllib.parse.urlsplit(SITE)):
        out.append(issue("warn", "canonical-other", u, f"canonical points elsewhere: {canon}"))
    if len(pg["h1"]) != 1:
        out.append(issue("warn", "h1-count", u, f"{len(pg['h1'])} <h1> tags (want exactly 1)"))
    prev = 0
    for lvl, text in pg["headings"]:
        if prev and lvl > prev + 1:
            out.append(issue("info", "heading-skip", u, f"heading jumps h{prev}→h{lvl} at {text[:50]!r}"))
            break
        prev = lvl
    if pg["imgs_no_alt"]:
        out.append(issue("warn", "img-alt", u, f"{len(pg['imgs_no_alt'])} image(s) with no alt: "
                         + ", ".join(s.rsplit('/', 1)[-1][:40] for s in pg["imgs_no_alt"][:4])))
    if pg["jsonld_errors"]:
        out.append(issue("error", "jsonld-invalid", u, "structured data doesn't parse: " + pg["jsonld_errors"][0]))
    if not pg["jsonld_types"]:
        out.append(issue("info", "jsonld-none", u, "no structured data"))
    missing_og = [k for k in ("og_title", "og_image") if not pg[k]]
    if missing_og:
        out.append(issue("info", "og-missing", u, "missing or empty " + " and ".join(k.replace("_", ":") for k in missing_og)))
    if pg["words"] < THIN_WORDS:
        out.append(issue("warn", "thin", u, f"only {pg['words']} words of text"))
    if not pg["lang"]:
        out.append(issue("info", "lang", u, "<html> has no lang"))
    if not pg["viewport"]:
        out.append(issue("warn", "viewport", u, "no viewport meta"))
    if pg["insecure"]:
        out.append(issue("warn", "mixed-content", u, "http:// resources: " + ", ".join(pg["insecure"][:3])))
    missing_lines = [k + "/" for k, ok in pg["line_links"].items() if not ok and not u.startswith(k)]
    if missing_lines:
        out.append(issue("info", "no-line-links", u, "no link to " + ", ".join(missing_lines)))
    return out


def site_issues(pages: list[dict], sitemap: list[str], origin: str, link_status: dict, inbound: dict) -> list[dict]:
    out = []
    for field, code in (("title", "dup-title"), ("description", "dup-desc")):
        groups = defaultdict(list)
        for p in pages:
            if p.get(field):
                groups[p[field].strip().lower()].append(p["path"])
        for paths in groups.values():
            if len(paths) > 1:
                out.append(issue("warn", code, paths[0], f"same {field} on: " + ", ".join(paths[:6])))
    smap = {urllib.parse.urlsplit(u).path for u in sitemap}
    for link, s in sorted(link_status.items()):
        src = ", ".join(sorted(inbound.get(link, []))[:3])
        if link.startswith(origin):
            path = link[len(origin):] or "/"
            if s >= 400 or s == 0:
                out.append(issue("error", "broken-internal", path, f"HTTP {s}, linked from {src}"))
            elif path not in smap and s == 200 and not re.search(r"\.\w{2,4}$", path):
                out.append(issue("info", "not-in-sitemap", path, f"linked from {src} but missing from sitemap"))
        elif s in (404, 410) or s == 0:
            out.append(issue("warn", "broken-external", link, f"HTTP {s or 'unreachable'}, linked from {src}"))
    for p in pages:
        if p["path"] != "/" and not inbound.get(p["url"]):
            out.append(issue("warn", "orphan", p["path"], "no internal links point to this page"))
    return out


def host_issues(origin: str) -> list[dict]:
    out = []
    s, _, body, _ = http_get(f"{origin}/robots.txt")
    text = body.decode("utf-8", "replace")
    if s != 200:
        out.append(issue("error", "robots", "/robots.txt", f"HTTP {s}"))
    else:
        if "sitemap:" not in text.lower():
            out.append(issue("warn", "robots", "/robots.txt", "doesn't declare the sitemap"))
        if re.search(r"(?im)^disallow:\s*/\s*$", text):
            out.append(issue("error", "robots", "/robots.txt", "Disallow: / blocks the whole site"))
    if origin == "https://rainscope.ca":
        for src in ("http://rainscope.ca/", "https://www.rainscope.ca/"):
            s, final, _, _ = http_get(src)
            f = urllib.parse.urlsplit(final)
            if (f.scheme, f.netloc.lower()) != ("https", "rainscope.ca"):
                out.append(issue("error", "redirect", src, f"ends at {final} (HTTP {s}), not https://rainscope.ca"))
    return out


# ---------------------------------------------------------------- Claude

REPORT_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "required": ["headline", "summary", "fixes"],
    "properties": {
        "headline": {"type": "string", "description": "One line, e.g. '3 high-priority SEO fixes this week'"},
        "summary": {"type": "string", "description": "2-4 plain sentences on the site's SEO health and change since last week"},
        "fixes": {"type": "array", "maxItems": 10, "items": {
            "type": "object", "additionalProperties": False,
            "required": ["priority", "title", "pages", "problem", "fix", "where"],
            "properties": {
                "priority": {"type": "string", "enum": ["high", "medium", "low"]},
                "title": {"type": "string", "description": "Short name of the fix"},
                "pages": {"type": "array", "items": {"type": "string"}},
                "problem": {"type": "string"},
                "fix": {"type": "string", "description": "Concrete change, including suggested new copy where relevant"},
                "where": {"type": "string", "enum": ["repo", "sanity", "cloudflare", "other"],
                          "description": "repo = a template/page/CSS/JS file in the git repo; sanity = content edited in Sanity Studio"},
                "files": {"type": "array", "items": {"type": "string"}},
                "sanity_edits": {"type": "array", "description": "Exact text edits to apply automatically when where=sanity",
                    "items": {"type": "object", "additionalProperties": False,
                              "required": ["doc_type", "path", "value"],
                              "properties": {
                                  "doc_type": {"type": "string", "enum": ["page", "siteSettings"]},
                                  "slug": {"type": "string", "description": "page slug: landing, filmworks, live, rentals, shop or about"},
                                  "path": {"type": "string", "description": "field path, e.g. title, description, heroSubtitle, or panels[id==\"live\"].subtitle"},
                                  "value": {"type": "string", "description": "the complete new text"}}}},
                "redirects": {"type": "array", "description": "Cloudflare host redirects to add when where=cloudflare",
                    "items": {"type": "object", "additionalProperties": False, "required": ["from_host"],
                              "properties": {"from_host": {"type": "string", "description": "e.g. www.rainscope.ca; always redirects to https://rainscope.ca keeping the path"}}}},
            }}},
    },
}

AUDIT_PROMPT = """You are the SEO lead for rainscope.ca, Vancouver, BC. Rainscope is three
equally important business lines, each with its own section of the site:
  - Rentals: film/camera, lens, grip and AV gear rental (/rentals/)
  - Filmworks: video production, narrative films, commercials (/filmworks/)
  - Live: live event AV and production, webcasting (/live/)
Weigh all three when ranking; don't skew priorities toward one line, and
favour fixes that help each line rank for its own local searches. The site is Eleventy (this repo, your
working directory) on Cloudflare Pages. Page text, titles and descriptions for
most pages come from Sanity CMS: they are fetched at build time into
_data/*.json, so changes to that copy must be made in Sanity (where="sanity"),
not by editing _data. For every sanity fix, fill sanity_edits with the exact
final text for each field (read _data/sitePages.json and studio/schemas/ to
get the doc slug and field names right; each edit replaces one text field in
full, and titles should stay under 60 characters, descriptions under 160).
For a cloudflare fix about a host that should redirect to https://rainscope.ca,
fill redirects. Fixes are applied automatically as soon as the owner approves,
so only put text in sanity_edits that you are confident is right. Templates, layouts, blog posts, CSS
and JS are in the repo (where="repo"). You may read repo files to find where
a problem comes from and name the files.

Below are this week's automated crawl findings and per-page data. Rank the
real problems by likely search impact across the three lines and propose up to 10 concrete fixes. Merge repeated issues into one fix.
Ignore noise (e.g. an "info" with no real impact). Write suggested new titles
and meta descriptions in full. Rental items have no pages of their own on
purpose (they will come with a future app): do not suggest per-item rental
pages. No emoji.

CHANGE SINCE LAST AUDIT
{diff}

FINDINGS (severity | check | page | detail)
{issues}

PAGES (path | HTTP | words | title | description | h1 | structured data)
{pages}
"""


def claude_cmd(tools: str, schema: dict) -> list[str]:
    claude = os.environ.get("CLAUDE_BIN") or shutil.which("claude")
    if not claude:
        raise RuntimeError("claude CLI not found on PATH")
    cmd = [claude, "-p", "--output-format", "json", "--json-schema", json.dumps(schema),
           "--tools", tools, "--allowedTools", tools, "--no-session-persistence"]
    if os.environ.get("RS_CLAUDE_MODEL"):
        cmd += ["--model", os.environ["RS_CLAUDE_MODEL"]]
    return cmd


def run_claude(cmd: list[str], prompt: str, cwd: Path) -> dict:
    env = dict(os.environ)
    env.pop("ANTHROPIC_API_KEY", None)  # use the subscription login, not API billing
    proc = subprocess.run(cmd, input=prompt, capture_output=True, text=True,
                          timeout=CLAUDE_TIMEOUT, env=env, cwd=str(cwd))
    if proc.returncode != 0:
        raise RuntimeError(f"claude exited {proc.returncode}: {(proc.stderr or proc.stdout)[-1500:]}")
    env_out = json.loads(proc.stdout)
    if env_out.get("is_error"):
        raise RuntimeError(f"claude error: {str(env_out.get('result'))[:1500]}")
    return env_out.get("structured_output") or json.loads(
        re.search(r"\{.*\}", env_out.get("result") or "", re.S).group(0))


def fallback_report(issues: list[dict], diff: str) -> dict:
    by_code = defaultdict(list)
    for i in issues:
        if i["sev"] != "info":
            by_code[(i["sev"], i["code"])].append(i)
    fixes = []
    for (sev, code), items in sorted(by_code.items(), key=lambda kv: (SEV_RANK[kv[0][0]], -len(kv[1]))):
        fixes.append({"priority": "high" if sev == "error" else "medium", "title": code,
                      "pages": [i["url"] for i in items][:8], "problem": items[0]["detail"],
                      "fix": f"Fix '{code}' on the listed pages.", "where": "repo"})
    return {"headline": f"{len(fixes)} kinds of SEO issue found (Claude unavailable, raw findings)",
            "summary": "Claude wasn't available this run, so these are the automated findings grouped by check.",
            "fixes": fixes[:10]}


# ---------------------------------------------------------------- report

def issue_key(i: dict) -> str:
    return f"{i['code']}|{i['url']}"


def render_markdown(date: str, origin: str, report: dict, issues: list[dict], pages: list[dict], diff: str) -> str:
    lines = [f"# SEO audit: {origin} ({date})", "", f"**{report['headline']}**", "", report["summary"], "",
             f"_{diff}_", "", "## Suggested fixes", ""]
    for n, f in enumerate(report["fixes"], 1):
        lines += [f"### {n}. [{f['priority']}] {f['title']} ({f['where']})",
                  f"Pages: {', '.join(f['pages'][:10]) or 'site-wide'}",
                  (f"Files: {', '.join(f.get('files') or [])}" if f.get("files") else ""),
                  "", f"**Problem:** {f['problem']}", "", f"**Fix:** {f['fix']}", ""]
    lines += ["## All findings", "", "| Severity | Check | Page | Detail |", "|---|---|---|---|"]
    for i in sorted(issues, key=lambda i: (SEV_RANK[i["sev"]], i["code"], i["url"])):
        lines.append(f"| {i['sev']} | {i['code']} | {i['url']} | {i['detail'].replace('|', '/')} |")
    lines += ["", "## Pages", "", "| Page | Words | Title | Description chars | Structured data |", "|---|---|---|---|---|"]
    for p in pages:
        lines.append(f"| {p['path']} | {p['words']} | {(p['title'] or '').replace('|', '/')} | "
                     f"{len(p['description'] or '')} | {', '.join(p['jsonld_types'])} |")
    return "\n".join(x for x in lines if x is not None) + "\n"


def discord_upload(content: str, embed: dict, filename: str, data: bytes, reply_to: str | None = None) -> dict:
    body = {"content": content[:1990], "embeds": [embed], "allowed_mentions": {"parse": []},
            "attachments": [{"id": 0, "filename": filename}]}
    if reply_to:
        body["message_reference"] = {"message_id": reply_to, "fail_if_not_exists": False}
    b = uuid.uuid4().hex
    payload = (f"--{b}\r\nContent-Disposition: form-data; name=\"payload_json\"\r\n"
               f"Content-Type: application/json\r\n\r\n{json.dumps(body)}\r\n"
               f"--{b}\r\nContent-Disposition: form-data; name=\"files[0]\"; filename=\"{filename}\"\r\n"
               f"Content-Type: text/markdown\r\n\r\n").encode() + data + f"\r\n--{b}--\r\n".encode()
    req = urllib.request.Request(
        f"{review.API}/channels/{review.channel()}/messages", data=payload, method="POST",
        headers={"Authorization": f"Bot {os.environ['DISCORD_BOT_TOKEN']}", "User-Agent": "DiscordBot (https://rainscope.ca, 1.0)",
                 "Content-Type": f"multipart/form-data; boundary={b}"})
    with urllib.request.urlopen(req, timeout=60) as res:
        return json.loads(res.read())


def fixes_embed(report: dict, date: str) -> dict:
    icon = {"high": "🔴", "medium": "🟠", "low": "⚪"}
    rows = [f"**{n}.** {icon.get(f['priority'], '')} {f['title']} · _{f['where']}_"
            for n, f in enumerate(report["fixes"], 1)]
    return {"title": report["headline"][:256],
            "description": (report["summary"] + "\n\n" + "\n".join(rows))[:4000],
            "footer": {"text": f"SEO audit {date} · full report attached"}}


def load_pending() -> dict | None:
    return json.loads(PENDING.read_text()) if PENDING.exists() else None


def save_pending(p: dict | None) -> None:
    STATE.mkdir(parents=True, exist_ok=True)
    if p is None:
        PENDING.unlink(missing_ok=True)
    else:
        PENDING.write_text(json.dumps(p, indent=1, ensure_ascii=False))


# ---------------------------------------------------------------- audit

def audit(args) -> int:
    origin = (args.origin or SITE).rstrip("/")
    date = dt.date.today().isoformat()
    urls = sitemap_urls(origin)
    if args.limit:
        urls = urls[: args.limit]
    log(f"{len(urls)} pages in sitemap")
    rendered = asyncio.run(crawl(urls))
    pages = [analyze(u, rendered.get(u, (0, ""))[1], rendered.get(u, (0, ""))[0], origin) for u in urls]

    inbound: dict[str, set] = defaultdict(set)
    for p in pages:
        for link in p["internal"] + p["external"]:
            if link != p["url"]:
                inbound[link].add(p["path"])
    known = {p["url"] for p in pages if p["status"] == 200}
    to_check = {l for l in inbound if l.startswith(origin) and l not in known}
    externals = sorted(l for l in inbound if not l.startswith(origin))[:MAX_EXTERNAL]
    log(f"checking {len(to_check)} internal and {len(externals)} external links")
    link_status = check_links(to_check | set(externals))

    issues = host_issues(origin) + site_issues(pages, urls, origin, link_status, inbound)
    for p in pages:
        issues += page_issues(p, origin)
    sev = Counter(i["sev"] for i in issues)
    log(f"findings: {dict(sev)}")

    last_path = STATE / "last.json"
    if last_path.exists():
        last = {issue_key(i) for i in json.loads(last_path.read_text())["issues"]}
        now = {issue_key(i) for i in issues}
        diff = f"{len(now - last)} new and {len(last - now)} resolved findings since the last audit"
    else:
        diff = "first audit, no previous run to compare"

    report = None
    if not args.no_claude:
        try:
            prompt = AUDIT_PROMPT.format(
                diff=diff,
                issues="\n".join(f"{i['sev']} | {i['code']} | {i['url']} | {i['detail']}"
                                 for i in sorted(issues, key=lambda i: SEV_RANK[i["sev"]])[:400]),
                pages="\n".join(f"{p['path']} | {p['status']} | {p['words']} | {p['title']} | {p['description']} | "
                                f"{' / '.join(p['h1'])} | {', '.join(p['jsonld_types'])}" for p in pages))
            log("asking Claude to rank the findings")
            report = run_claude(claude_cmd("Read,Glob,Grep", REPORT_SCHEMA), prompt, REPO)
        except Exception as e:  # noqa: BLE001
            log(f"Claude step failed, sending raw findings: {e}")
    report = report or fallback_report(issues, diff)

    md = render_markdown(date, origin, report, issues, pages, diff)
    if args.dry_run:
        print(md)
        return 0
    STATE.mkdir(parents=True, exist_ok=True)
    (STATE / f"{date}.md").write_text(md, encoding="utf-8")
    last_path.write_text(json.dumps({"date": date, "issues": issues, "pages": pages, "report": report}, indent=1))

    lock = review.Lock().__enter__()  # serialize with poll() so it can't overwrite the new report's state
    try:
        old = load_pending()
        if old and old.get("branch"):
            review.git("push", "origin", "--delete", old["branch"], check=False)
            remove_worktree()
        auto = [n for n, f in enumerate(report["fixes"], 1) if automatable(f)]
        howto = ("Tap ✅ to apply everything automatically (repo fixes go live, Sanity copy is edited, "
                 f"redirects added: items {', '.join(map(str, auto))}), or pick numbers first to apply only those. "
                 "❌ dismisses. Replying **approve**, **fix 1 3** or **skip** works too." if auto else
                 "Nothing here can be applied automatically; the items above need a manual change.")
        msg = discord_upload(f"🔎 Weekly SEO audit of {origin}: {diff}.\n{howto}", fixes_embed(report, date),
                             f"seo-audit-{date}.md", md.encode())
        save_pending({"date": date, "report": report, "bot_message_ids": [msg["id"]], "last_seen_id": msg["id"],
                      "stage": "report"})
        review.add_reactions(msg["id"], [review.OK, review.NO] + review.NUMBERS[:len(report["fixes"])])
    finally:
        lock.__exit__(None, None, None)
    log("posted report to Discord")
    return 0


# ---------------------------------------------------------------- applying an approval

FIX_SCHEMA = {
    "type": "object", "additionalProperties": False, "required": ["summary", "manual"],
    "properties": {
        "summary": {"type": "string", "description": "What you changed, 1-5 short bullet lines"},
        "manual": {"type": "string", "description": "Anything that still needs a manual change, or empty"},
    },
}

FIX_PROMPT = """You are fixing SEO issues on rainscope.ca, an Eleventy site (this directory)
deployed by Cloudflare Pages. Rainscope has three equal business lines: Rentals,
Filmworks (video production) and Live (event AV/production); keep copy accurate to
the page's line. Make the smallest correct edits to templates,
layouts, pages, blog posts, CSS or JS in this repo to fix the items below.
These changes go live as soon as you finish, so be careful and keep every
page valid.

Rules:
- Do NOT edit _data/*.json (generated from Sanity CMS at build time),
  blog-pipeline/, worker/, studio/, package files or any .env file. Sanity
  copy changes are applied separately; don't fake them in a template.
- Keep the design and wording style; don't restructure pages.
- Don't add per-item rental pages.
- Only change what the fixes call for.

{extra}FIXES TO MAKE (JSON)
{fixes}
"""


def automatable(f: dict) -> bool:
    return (f["where"] == "repo" or (f["where"] == "sanity" and bool(f.get("sanity_edits")))
            or (f["where"] == "cloudflare" and bool(f.get("redirects"))))


def remove_worktree() -> None:
    review.git("worktree", "remove", "--force", str(WORKTREE), check=False)
    shutil.rmtree(WORKTREE, ignore_errors=True)
    review.git("worktree", "prune", check=False)


def wt_git(*args: str, check: bool = True) -> str:
    proc = subprocess.run(["git", *args], cwd=WORKTREE, capture_output=True, text=True)
    if check and proc.returncode != 0:
        raise RuntimeError(f"git {' '.join(args)} failed: {proc.stderr.strip()}")
    return proc.stdout.strip()


def apply_fixes(fixes: list[dict], extra: str) -> tuple[str, str, list[str]]:
    prompt = FIX_PROMPT.format(extra=(f"OWNER INSTRUCTIONS\n{extra.strip()[:3000]}\n\n" if extra.strip() else ""),
                               fixes=json.dumps(fixes, indent=1, ensure_ascii=False))
    cmd = claude_cmd("Read,Edit,Write,Glob,Grep", FIX_SCHEMA) + ["--permission-mode", "acceptEdits"]
    out = run_claude(cmd, prompt, WORKTREE)
    proc = subprocess.run(["git", "status", "--porcelain", "-z", "--untracked-files=all"],
                          cwd=WORKTREE, capture_output=True, text=True, check=True)
    changed = [e[3:] for e in proc.stdout.split("\0") if len(e) > 3]
    bad = [f for f in changed if PROTECTED.match(f)]
    for f in bad:
        wt_git("checkout", "HEAD", "--", f, check=False)
        wt_git("clean", "-fdq", "--", f, check=False)
    changed = [f for f in changed if f not in bad]
    if bad:
        log(f"reverted edits to protected files: {bad}")
    return out["summary"], out.get("manual", ""), changed


def build_check() -> str:
    """Build the committed worktree with Eleventy before anything goes live. Skipped if deps aren't installed."""
    eleventy = REPO / "node_modules" / ".bin" / "eleventy"
    if not eleventy.exists():
        return "build not checked (run `npm ci` in the repo on RS SERVER to enable the pre-merge build check)"
    link = WORKTREE / "node_modules"
    out = STATE / "build-check"
    shutil.rmtree(out, ignore_errors=True)
    try:
        link.symlink_to(REPO / "node_modules")
        proc = subprocess.run([str(eleventy), f"--output={out}"], cwd=WORKTREE, capture_output=True, text=True, timeout=600)
    finally:
        link.unlink(missing_ok=True)
        shutil.rmtree(out, ignore_errors=True)
    if proc.returncode != 0:
        raise RuntimeError("the site failed to build with these changes: " + (proc.stderr or proc.stdout)[-400:])
    return "site build passed"


def parse_selection(text: str) -> tuple[list[int], str]:
    """'fix 1 3' -> ([1, 3], ''); 'fix keep the home title' -> ([], 'keep the home title')."""
    rest = re.sub(r"^\s*\w+[\s:,]*", "", text, count=1)
    if rest and re.fullmatch(r"[\d\s,&]*(?:and[\d\s,&]*)*", rest):
        return [int(n) for n in re.findall(r"\d+", rest)], ""
    return [], rest.strip()


def run_approved(p: dict, nums: list[int], extra: str, reply_to: str) -> bool:
    """One approval does it all: repo fixes -> Sanity -> Cloudflare -> merge to main."""
    picked = [f for n, f in enumerate(p["report"]["fixes"], 1) if (n in nums if nums else True)]
    todo = [f for f in picked if automatable(f)]
    manual = [f["title"] for f in picked if not automatable(f)]
    if not todo:
        review.send("There's nothing here I can apply automatically for that selection.", reply_to=reply_to)
        return False
    review.send(f"🛠️ Applying {len(todo)} item(s)…", reply_to=reply_to)
    repo_fixes = [f for f in todo if f["where"] == "repo"]
    sanity_edits = [{"doc": {"type": e["doc_type"], **({"slug": e["slug"]} if e.get("slug") else {})},
                     "path": e["path"], "value": e["value"]}
                    for f in todo if f["where"] == "sanity" for e in f["sanity_edits"]]
    redirects = [r for f in todo if f["where"] == "cloudflare" for r in f["redirects"]]
    cfg = seo_apply.configured()
    if sanity_edits and not cfg["sanity"]:
        manual += [f["title"] + " (SANITY_WRITE_TOKEN missing)" for f in todo if f["where"] == "sanity"]
        sanity_edits = []
    if redirects and not cfg["cloudflare"]:
        manual += [f["title"] + " (CLOUDFLARE_API_TOKEN missing)" for f in todo if f["where"] == "cloudflare"]
        redirects = []

    done: list[str] = []
    undo: dict = {"sanity": [], "redirects": [], "merge": None}
    branch = f"seo-fix/{p['date']}"
    try:
        changed: list[str] = []
        note = ""
        if repo_fixes:
            remove_worktree()
            review.git("fetch", "origin", "main")
            review.git("worktree", "add", "--force", "-B", branch, str(WORKTREE), "origin/main")
            summary, claude_manual, changed = apply_fixes(repo_fixes, extra)
            if claude_manual.strip():
                manual.append(claude_manual.strip())
            if changed:
                wt_git("add", "-A")
                wt_git("commit", "-m", f"SEO fixes from weekly audit {p['date']}\n\n{summary}")
                note = build_check()
                done.append("Repo: " + summary.strip() + f"\nFiles: {', '.join(changed)} ({note})")
            else:
                manual.append("repo fixes: Claude made no changes")
        if sanity_edits:
            lines, undo["sanity"] = seo_apply.apply_sanity(sanity_edits)
            done += lines
        if redirects:
            lines, undo["redirects"] = seo_apply.apply_redirects(redirects)
            done += lines
        if changed:
            review.git("fetch", "origin", "main")
            wt_git("checkout", "--detach", "origin/main")
            wt_git("merge", "--no-ff", "-m", f"Merge SEO fixes from audit {p['date']}", branch)
            undo["merge"] = wt_git("rev-parse", "HEAD")
            wt_git("push", "origin", "HEAD:main")
    except Exception as e:  # noqa: BLE001
        log(f"apply failed, rolling back: {e}")
        # A group that failed midway already rolled itself back and attached what it couldn't revert.
        for key, fn in (("sanity", seo_apply.undo_sanity), ("redirects", seo_apply.undo_redirects)):
            undo[key] = e.leftover if getattr(e, "group", None) == key else fn(undo[key])
        stuck = [k for k in ("sanity", "redirects") if undo[k]]
        if stuck:
            msg = review.send(f"⚠️ It failed ({str(e)[:300]}) and I couldn't roll back everything: "
                              f"{', '.join(stuck)} changes are still live. Reply **undo** to retry the rollback.",
                              reply_to=reply_to)
            p.update({"stage": "done", "undo": undo, "bot_message_ids": [msg["id"]],
                      "last_seen_id": msg["id"], "done_at": time.time()})
            review.add_reactions(msg["id"], [review.UNDO])
            return True
        review.send(f"⚠️ Nothing was left half-applied. It failed with: {str(e)[:400]}\n"
                    "Reply **approve** to try again, or **skip**.", reply_to=reply_to)
        return False
    finally:
        remove_worktree()
        review.git("push", "origin", "--delete", branch, check=False)
        review.git("branch", "-D", branch, check=False)

    body = "\n".join(f"• {d}" for d in done)
    if manual:
        body += "\n\n**Still manual:** " + "; ".join(manual)
    msg = review.send(f"✅ Done. Everything you approved is applied; the site rebuilds in a couple of minutes.\n"
                      f"{body}\n\nTap ↩️ or reply **undo** to revert all of it.", reply_to=reply_to)
    review.add_reactions(msg["id"], [review.UNDO])
    p.update({"stage": "done", "undo": undo, "bot_message_ids": [msg["id"]], "last_seen_id": msg["id"],
              "done_at": time.time()})
    return True


def undo_all(p: dict, reply_to: str) -> bool:
    """Revert everything. Returns True when fully reverted; otherwise keeps what's left in p['undo'] for a retry."""
    u = p.get("undo") or {}
    problems = []
    if u.get("merge"):
        try:
            remove_worktree()
            review.git("fetch", "origin", "main")
            review.git("worktree", "add", "--force", "--detach", str(WORKTREE), "origin/main")
            wt_git("revert", "-m", "1", "--no-edit", u["merge"])
            wt_git("push", "origin", "HEAD:main")
            u["merge"] = None
        except Exception as e:  # noqa: BLE001
            problems.append(f"repo revert failed ({str(e)[:200]}); revert merge commit {u['merge'][:8]} by hand")
        finally:
            remove_worktree()
    for key, fn in (("sanity", seo_apply.undo_sanity), ("redirects", seo_apply.undo_redirects)):
        u[key] = fn(u.get(key) or [])
        if u[key]:
            problems.append(f"{key} undo failed for {len(u[key])} change(s)")
    p["undo"] = u
    if problems:
        review.send("⚠️ Partly reverted: " + "; ".join(problems) + ". Reply **undo** to retry.", reply_to=reply_to)
        return False
    review.send("↩️ Reverted.", reply_to=reply_to)
    return True


APPROVE_WORDS = review.APPROVE | {"fix", "apply", "all", "ok", "okay", "do it", "approve all", "fix all"}


def poll(_args=None) -> int:
    with review.Lock():
        p = load_pending()
        if not p:
            return 0
        mid = p["bot_message_ids"][-1]
        try:
            if p["stage"] == "done":
                if time.time() - p.get("done_at", 0) > 3 * 86400:
                    save_pending(None)
                    return 0
                if not p.get("undo_tried") and review.reacted(mid, review.UNDO):
                    p["undo_tried"] = True  # a retry after a partial failure needs a reply, not the same tap
                    save_pending(p if not undo_all(p, mid) else None)
                    return 0
            else:
                if not p.get("reactions_off") and review.reacted(mid, review.NO):
                    review.send("🗑️ Dismissed. See you at next week's audit.", reply_to=mid)
                    save_pending(None)
                    return 0
                if not p.get("reactions_off") and review.reacted(mid, review.OK):
                    nums = [n for n, e in enumerate(review.NUMBERS[:len(p["report"]["fixes"])], 1)
                            if review.reacted(mid, e)]
                    if not run_approved(p, nums, "", mid):
                        p["reactions_off"] = True  # don't retry the same ✅ every minute; a reply still can
                    save_pending(p)
                    return 0
        except Exception as e:  # noqa: BLE001
            log(f"reaction handling failed: {e}")
        msgs = review.discord("GET", f"/channels/{review.channel()}/messages?after={p['last_seen_id']}&limit=100") or []
        for m in sorted(msgs, key=lambda m: int(m["id"])):
            p["last_seen_id"] = m["id"]
            save_pending(p)
            ref = (m.get("message_reference") or {}).get("message_id")
            if ref not in p["bot_message_ids"] or not review.is_reviewer(m.get("author") or {}):
                continue
            text = (m.get("content") or "").strip()
            word = re.sub(r"[^a-z ]", "", text.lower()).strip()
            first = word.split(" ")[0] if word else ""
            log(f"reply: {text[:80]!r}")
            try:
                if p["stage"] == "done":
                    if first == "undo" or word in {"revert", "roll back", "rollback"}:
                        save_pending(p if not undo_all(p, m["id"]) else None)
                        return 0
                    review.send("Reply **undo** to revert this, otherwise nothing more is needed.", reply_to=m["id"])
                elif word in review.SKIP:
                    review.send("🗑️ Dismissed. See you at next week's audit.", reply_to=m["id"])
                    save_pending(None)
                    return 0
                elif first in APPROVE_WORDS or word in APPROVE_WORDS:
                    nums, extra = parse_selection(text)
                    run_approved(p, nums, extra, m["id"])
                    save_pending(p)
                    return 0
                else:
                    review.send("Tap ✅ (or reply **approve**) to apply everything, **fix 1 3** for only some items, "
                                "or **skip**.", reply_to=m["id"])
            except Exception as e:  # noqa: BLE001
                log(f"failed: {e}")
                review.send(f"⚠️ That didn't work: {str(e)[:300]}", reply_to=m["id"])
            save_pending(p)
    return 0


def status(_args=None) -> int:
    p = load_pending()
    print(json.dumps({k: v for k, v in p.items() if k != "report"}, indent=1) if p else "Nothing waiting.")
    return 0


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("cmd", nargs="?", default="audit", choices=["audit", "poll", "status"])
    ap.add_argument("--dry-run", action="store_true", help="print the report, don't post or save")
    ap.add_argument("--no-claude", action="store_true", help="skip the Claude ranking step")
    ap.add_argument("--origin", help="audit another origin, e.g. http://localhost:8080 (default RS_SITE_ORIGIN)")
    ap.add_argument("--limit", type=int, help="only audit the first N sitemap pages")
    a = ap.parse_args()
    sys.exit({"audit": audit, "poll": poll, "status": status}[a.cmd](a))
