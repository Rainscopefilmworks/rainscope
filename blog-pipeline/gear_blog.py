#!/usr/bin/env python3
"""
Weekly "trending gear" blog generator for rainscope.ca.

Pipeline:
  1. Load the rental inventory from the live list on rainscope.ca
     (/api/rentals/catalog, the list /rentals/ shows). If it can't be read after
     retries, alert Discord and stop: nothing is written or published.
  2. Crawl gear news sites (sources.json) with crawl4AI.
  3. Ask Claude (via the Claude Code CLI, `claude -p`, signed in with a
     Claude subscription, so no API key) to pick what's trending and match
     it to gear we rent.
  4. Write a Markdown post into blog/posts/ that Eleventy renders at
     /blog/<slug>/, with every gear card linking to the item's page under /rentals/.

If the `claude` CLI is missing or fails, a no-AI "template" writer is used so
the weekly post still goes out.

Usage:
  python gear_blog.py                 # full run, writes the post
  python gear_blog.py --dry-run       # print the post instead of writing
  python gear_blog.py --writer template
  python gear_blog.py --inventory-file catalog.json --crawl-cache crawl.json
  python gear_blog.py --revise "Shorter title, swap the ATEM for the Roland"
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
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
POSTS_DIR = REPO / "blog" / "posts"

SITE_ORIGIN = os.environ.get("RS_SITE_ORIGIN", "https://rainscope.ca")
CATALOG_URL = SITE_ORIGIN + "/api/rentals/catalog"
CATALOG_USER_AGENT = "rainscope-gear-blog/1.0 (+https://rainscope.ca)"
CATALOG_WAITS = (30, 120, 300)  # seconds to wait before each retry of the live list
MIN_ITEMS = int(os.environ.get("RS_MIN_ITEMS", "50"))  # fewer usable items than this means a bad read

MAX_CHARS_PER_SOURCE = int(os.environ.get("RS_MAX_CHARS_PER_SOURCE", "7000"))
CLAUDE_TIMEOUT_SECS = int(os.environ.get("RS_CLAUDE_TIMEOUT", "900"))


def log(msg: str) -> None:
    print(f"[gear-blog {dt.datetime.now():%H:%M:%S}] {msg}", file=sys.stderr, flush=True)


def normalize(s: str) -> str:
    s = (s or "").lower().replace("&", " and ")
    s = re.sub(r"[^a-z0-9]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def slugify(s: str) -> str:
    return re.sub(r"-+", "-", re.sub(r"[^a-z0-9]+", "-", (s or "").lower())).strip("-")


# --------------------------------------------------------------------------
# 1. Inventory
# --------------------------------------------------------------------------

class CatalogUnavailable(RuntimeError):
    """The live rental list could not be read."""


def get_catalog_once() -> dict:
    """One read of the live rental list. Raises CatalogUnavailable if it isn't usable."""
    req = urllib.request.Request(CATALOG_URL, headers={"User-Agent": CATALOG_USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=60) as res:
            if res.getcode() != 200:
                raise CatalogUnavailable(f"HTTP {res.getcode()}")
            body = res.read()
    except urllib.error.HTTPError as e:
        raise CatalogUnavailable(f"HTTP {e.code}") from None
    except (urllib.error.URLError, OSError) as e:
        raise CatalogUnavailable(f"network error: {e}") from None
    try:
        catalog = json.loads(body)
    except ValueError:
        raise CatalogUnavailable("the response was not JSON") from None
    if not isinstance(catalog, dict) or catalog.get("source") != "app":
        source = catalog.get("source") if isinstance(catalog, dict) else None
        raise CatalogUnavailable(f"unexpected source {source!r}")
    try:
        usable = len(rental_items(catalog))
    except (AttributeError, KeyError, TypeError, ValueError) as e:
        raise CatalogUnavailable(f"malformed list ({e})") from None
    if usable < MIN_ITEMS:
        raise CatalogUnavailable(f"only {usable} usable items, expected at least {MIN_ITEMS}")
    return catalog


def fetch_catalog() -> dict:
    """The live rental list that /rentals/ is built from. Retries with waits, then raises CatalogUnavailable."""
    reason = ""
    for attempt, wait in enumerate((*CATALOG_WAITS, None), start=1):
        try:
            return get_catalog_once()
        except CatalogUnavailable as e:
            reason = str(e)
            log(f"live rental list: attempt {attempt} failed ({reason})")
            if wait is None:
                break
            time.sleep(wait)
    raise CatalogUnavailable(reason)


def money(x) -> str:
    """Whole dollars without cents ($30), otherwise two decimals ($2.50)."""
    return f"${x:.0f}" if float(x) == int(x) else f"${x:.2f}"


def photo_url(path: str | None) -> str:
    if not path:
        return ""
    url = path if path.startswith("http") else SITE_ORIGIN + path
    if path.startswith("/api/app/website/photo/") and "?" not in path:
        url += "?w=800"
    return url


def rental_items(catalog: dict) -> list[dict]:
    """Rentable gear from the live list, in the shape the blog writer and templates use."""
    group_photo = {}
    for g in catalog.get("groups") or []:
        photo = photo_url(g.get("imageUrl"))
        for opt in g.get("options") or []:
            if photo and opt.get("slug"):
                group_photo.setdefault(opt["slug"], photo)
    out = []
    for it in catalog.get("items") or []:
        slug = (it.get("slug") or "").strip()
        name = (it.get("name") or "").strip()
        dept_slug = (it.get("departmentSlug") or "").strip()
        if not (slug and name and dept_slug):
            continue
        day_cents = it.get("dayCents")
        price = None if it.get("priceOnRequest") or not day_cents else day_cents / 100
        out.append({
            "id": slug,
            "name": name,
            "maker": "" if it.get("maker") in (None, "Generic") else it["maker"],
            "category": it.get("department") or "",
            "subcategory": it.get("subcategory") or "",
            "price_per_day": price,
            "image": photo_url(it.get("imageUrl")) or group_photo.get(slug, ""),
            "url": f"/rentals/{dept_slug}/{slug}/",
        })
    out.sort(key=lambda x: x["name"].lower())
    return out


OWN_HOSTS = ("rainscope.ca", "www.rainscope.ca")
MD_LINK_TARGET = re.compile(r"\[([^\[\]]*)\]\(([^()\s]+)\)")
RENTALS_PATH = re.compile(r"^/rentals(?=[/?#]|$)")


def own_links(text: str, inventory: list[dict]) -> str:
    """Point our own links at pages that exist.

    Links to the home page or to any /rentals address become /rentals/, unless the
    address is an inventory item's page, which becomes that item's relative url.
    Other links (/live/, external) are left alone. Link text is never changed.
    """
    item_urls = {i["url"].rstrip("/"): i["url"] for i in inventory}

    def fix(m: re.Match) -> str:
        label, target = m.group(1), m.group(2)
        parts = urllib.parse.urlsplit(target)
        if parts.scheme in ("http", "https") and parts.netloc.lower() in OWN_HOSTS:
            path = parts.path
        elif not parts.scheme and not parts.netloc and target.startswith("/"):
            path = parts.path
        else:
            return m.group(0)
        path = path or "/"
        if path.rstrip("/") in item_urls:
            return f"[{label}]({item_urls[path.rstrip('/')]})"
        if path == "/" and (parts.query or parts.fragment):
            return m.group(0)  # a home link with #section or ?query is a different page; leave it
        if path == "/" or RENTALS_PATH.match(path):
            return f"[{label}](/rentals/)"
        return m.group(0)

    return MD_LINK_TARGET.sub(fix, text)


# --------------------------------------------------------------------------
# 2. Crawl
# --------------------------------------------------------------------------

MIN_TEXT_CHARS = int(os.environ.get("RS_MIN_TEXT_CHARS", "1500"))
MD_LINK = re.compile(r"\[([^\[\]]{25,200})\]\((https?://[^)\s]+)\)")


def same_site(url: str, base: str) -> bool:
    host = lambda u: urllib.parse.urlparse(u).netloc.lower().removeprefix("www.")
    return host(url) == host(base)


def looks_like_article(url: str) -> bool:
    path = urllib.parse.urlparse(url).path.rstrip("/")
    last = path.rsplit("/", 1)[-1]
    # A slug with several words, or a dated path; not tag/category/author pages.
    if re.search(r"/(tag|tags|category|categories|author|page|topics?)/", path + "/"):
        return False
    return last.count("-") >= 3 or bool(re.search(r"/20\d\d/\d\d/", path))


def article_links(base: str, text: str, raw_links: list[dict]) -> list[dict]:
    """Article links from the page's markdown and crawl4AI's link list, same site only."""
    found = [{"title": t, "url": u} for t, u in MD_LINK.findall(text)]
    found += [{"title": l.get("text") or l.get("title") or "", "url": l.get("href") or ""} for l in raw_links]
    out, seen = [], set()
    for l in found:
        title = re.sub(r"\s+", " ", re.sub(r"[*_#`!]", "", l["title"])).strip()
        url = l["url"].split("#")[0]
        if len(title) < 25 or url in seen or not same_site(url, base) or not looks_like_article(url):
            continue
        seen.add(url)
        out.append({"title": title[:200], "url": url})
    return out[:40]


def fetch_feed(url: str, limit: int = 25) -> list[dict]:
    """Read a site's published RSS/Atom feed (the syndication channel sites offer for this)."""
    import xml.etree.ElementTree as ET

    req = urllib.request.Request(url, headers={"User-Agent": "rainscope-gear-blog/1.0 (+https://rainscope.ca)"})
    with urllib.request.urlopen(req, timeout=30) as res:
        root = ET.fromstring(res.read())
    items = []
    for el in root.iter():
        if el.tag.rsplit("}", 1)[-1] not in ("item", "entry"):
            continue
        kids = {c.tag.rsplit("}", 1)[-1]: c for c in el}
        link_el = kids.get("link")
        link = ((link_el.get("href") or link_el.text) if link_el is not None else "") or ""
        title = (kids["title"].text if "title" in kids else "") or ""
        desc_el = kids.get("description") or kids.get("summary")
        desc = re.sub(r"<[^>]+>", " ", (desc_el.text if desc_el is not None else "") or "")
        if title.strip() and link.strip():
            items.append({"title": title.strip()[:200], "url": link.strip(),
                          "summary": re.sub(r"\s+", " ", desc).strip()[:300]})
        if len(items) >= limit:
            break
    return items


async def crawl_sources(sources: list[dict]) -> list[dict]:
    from crawl4ai import AsyncWebCrawler, BrowserConfig, CacheMode, CrawlerRunConfig

    browser_cfg = BrowserConfig(headless=True, verbose=False)
    run_cfg = CrawlerRunConfig(
        cache_mode=CacheMode.BYPASS,
        excluded_tags=["nav", "footer", "aside", "form", "script", "style"],
        remove_overlay_elements=True,
        remove_consent_popups=True,
        page_timeout=60000,
        word_count_threshold=4,
        exclude_social_media_links=True,
        check_robots_txt=True,  # skip pages a site asks crawlers not to fetch
    )

    results = []
    async with AsyncWebCrawler(config=browser_cfg) as crawler:
        crawled = await crawler.arun_many([s["url"] for s in sources], config=run_cfg)
        by_url = {r.url: r for r in crawled}
        for s, r in zip(sources, crawled):
            r = by_url.get(s["url"], r)
            text, raw_links = "", []
            if r.success:
                md = r.markdown
                text = getattr(md, "raw_markdown", None) or str(md or "")
                raw_links = (r.links or {}).get("internal", [])
            else:
                log(f"crawl failed: {s['name']} ({r.error_message})")
            links = article_links(s["url"], text, raw_links)

            used_feed = False
            if s.get("feed"):
                try:
                    feed = fetch_feed(s["feed"])
                    known = {l["url"] for l in links}
                    links += [{"title": f["title"], "url": f["url"]} for f in feed if f["url"] not in known]
                    text += "\n\nRecent headlines (RSS):\n" + "\n".join(
                        f"- [{f['title']}]({f['url']}) {f['summary']}" for f in feed)
                    used_feed = bool(feed)
                except Exception as e:  # noqa: BLE001
                    log(f"{s['name']}: feed failed ({e})")

            status = "ok" if len(text) >= MIN_TEXT_CHARS and links else ("weak" if text.strip() else "failed")
            results.append({
                "name": s["name"],
                "url": s["url"],
                "beat": s.get("beat", "film"),
                "text": text[:MAX_CHARS_PER_SOURCE],
                "articles": links[:40],
                "chars": len(text),
                "status": status,
                "feed": used_feed,
            })
            log(f"crawled {s['name']}: {len(text)} chars, {len(links)} article links [{status}]")
    return results


def source_report(crawl: list[dict]) -> dict:
    weak = [c["name"] for c in crawl if c.get("status") != "ok"]
    return {"ok": len(crawl) - len(weak), "total": len(crawl), "weak": weak}


# --------------------------------------------------------------------------
# 3a. Writer: Claude Code CLI (Claude subscription)
# --------------------------------------------------------------------------

POST_SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "required": ["title", "meta_description", "intro", "trends", "closing", "keywords"],
    "properties": {
        "title": {"type": "string", "description": "SEO title, max 60 chars"},
        "meta_description": {"type": "string", "description": "Max 155 chars"},
        "intro": {"type": "string", "description": "Markdown, 1-2 short paragraphs"},
        "trends": {
            "type": "array",
            "minItems": 2,
            "maxItems": 6,
            "items": {
                "type": "object",
                "additionalProperties": False,
                "required": ["gear", "beat", "heading", "body", "lead_in", "source_urls", "matches"],
                "properties": {
                    "gear": {"type": "string", "description": "Trending product or category name"},
                    "beat": {"type": "string", "enum": ["film", "live"]},
                    "heading": {"type": "string"},
                    "body": {"type": "string", "description": "Markdown, 2-4 sentences: what it is and why it's trending"},
                    "lead_in": {"type": "string", "description": "One short line before the rental list, ending in a colon"},
                    "source_urls": {"type": "array", "items": {"type": "string"}},
                    "matches": {
                        "type": "array",
                        "minItems": 1,
                        "maxItems": 3,
                        "items": {
                            "type": "object",
                            "additionalProperties": False,
                            "required": ["inventory_id", "why"],
                            "properties": {
                                "inventory_id": {"type": "string"},
                                "why": {"type": "string", "description": "One sentence on why it's a good rental alternative"},
                            },
                        },
                    },
                },
            },
        },
        "closing": {"type": "string", "description": "Markdown, short call to action to rent from Rainscope in Vancouver"},
        "keywords": {"type": "array", "items": {"type": "string"}},
    },
}

VOICE = """VOICE (how the owner writes; approved Jan 2, 2027)
- Say "we" for Rainscope and "you" for the reader. Never "I". In sentences write "we" or "us", not "Rainscope".
- Answer first. The first sentence of each section says what the news is. No warm-up.
- Short sentences, one thought each, mostly 5 to 15 words. Use contractions. Starting with "And", "But" or "So" is fine.
- Be straight about limits the news source gives. Don't add a catch, warning or advice of your own.
- Offer a swap the quick way: "Tight budget? Take this one."
- Use plain crew words: kit, boom, pick up, drop off. If a term needs explaining, use a few plain words.
- A little warmth is good: at most one "No worries" or one exclamation mark in the whole post. No hype.
- End with one easy next step, such as sending us a list and dates.
- No em dashes, en dashes or emoji. Never write world-class, cutting-edge, best-in-class or synergy.
- The quoted lines here show the style. Don't copy them word for word into every post.

NO MADE-UP OPINIONS
- Never say or hint that we, our crew or the owner used, tested, like, prefer or would pick any gear, or what our clients ask for.
- Matches are close alternatives. Only call one "the same" if it is the same product.
- Our gear list can be missing items, so never say we don't have, carry or stock something. Just say what we do have.
- Add no advice, uses or specs beyond the crawled text and what is plain from the gear's name. If unsure, leave it out.
- Say who reported the news, and keep USD on US prices."""

PROMPT_TEMPLATE = """You write the weekly "Trending Gear" blog post for Rainscope, a film and
live-production AV rental house in Vancouver, BC (rainscope.ca). The post
exists for SEO and to send readers to our rentals page.

This week's date: {date}

TASK
1. Read the news crawled this week (below). Pick {n_trends} pieces of film or
   live-production / event AV gear (cameras, lenses, lighting, audio,
   switchers, streaming, LED, projection, comms...) that are clearly getting
   attention right now. Mix film and live gear when the news supports it.
2. For each, choose 1-3 items from OUR RENTAL INVENTORY that a reader could
   rent today as the same thing or a close alternative. Use only the exact
   inventory ids listed. If nothing in inventory is a reasonable match, skip
   that trend and pick another. When two items fit about equally well, prefer
   the one marked "photo" (it shows a product picture on the post).
3. Write the post: a specific, keyword-rich title (include a product name and
   "rental" or "Vancouver" where natural), a meta description, a short intro,
   one section per trend, and a short closing.

RULES
- Only state facts supported by the crawled text; no invented specs, prices,
  or release dates. Hedge rumours as rumours.
- source_urls must be URLs that appear in the crawled material.
- Write in the VOICE below.
- intro: 2 or 3 short sentences. meta_description: say what's new by product name and that we rent close matches in Vancouver, in 1 to 3 short sentences. Neither may start with \"Trending\" or the date.
- lead_in: one short line before the rental list, ending in a colon, different in every section, such as \"We have two that fit:\" or \"Here's a close match:\". Any number in it must equal the number of matches.
- why: one short line on how the item fits. Don't repeat its price, which is printed beside it.
- closing: 2 or 3 short sentences that link to our [rentals page](/rentals/).
- Don't repeat these recently covered topics unless there's real news: {recent}
- To link our rentals page, write [text](/rentals/). Item links are added automatically, so don't link items yourself.
- Return only the JSON object matching the schema.

{voice}

OUR RENTAL INVENTORY (id | name | maker | category / subcategory | CAD/day | photo)
{inventory}

CRAWLED NEWS
{crawl}
"""


def inventory_lines(inventory: list[dict]) -> str:
    lines = []
    for i in inventory:
        category = i["category"] + (f" / {i['subcategory']}" if i.get("subcategory") else "")
        price = money(i["price_per_day"]) if i["price_per_day"] is not None else "-"
        lines.append(
            f"{i['id']} | {i['name']} | {i.get('maker') or '-'} | {category} | {price} | "
            + ("photo" if i.get("image") else "-")
        )
    return "\n".join(lines)


def crawl_blocks(crawl: list[dict]) -> str:
    blocks = []
    for c in crawl:
        arts = "\n".join(f"- {a['title']} <{a['url']}>" for a in c["articles"][:25])
        blocks.append(
            f"### {c['name']} ({c['beat']}) {c['url']}\nArticle links:\n{arts}\n\nPage text:\n{c['text']}"
        )
    return "\n\n".join(blocks)


def build_prompt(crawl: list[dict], inventory: list[dict], recent: list[str], date: str) -> str:
    return PROMPT_TEMPLATE.format(
        date=date,
        n_trends="4 to 5",
        recent=", ".join(recent) or "(none)",
        inventory=inventory_lines(inventory),
        crawl=crawl_blocks(crawl),
        voice=VOICE,
    )


def write_with_claude_cli(prompt: str) -> dict:
    claude = os.environ.get("CLAUDE_BIN") or shutil.which("claude")
    if not claude:
        raise RuntimeError("claude CLI not found on PATH (set CLAUDE_BIN)")
    cmd = [
        claude, "-p",
        "--output-format", "json",
        "--json-schema", json.dumps(POST_SCHEMA),
        "--tools", "",
        "--no-session-persistence",
    ]
    model = os.environ.get("RS_CLAUDE_MODEL")
    if model:
        cmd += ["--model", model]
    env = dict(os.environ)
    # Make sure an API key in the environment doesn't override the
    # subscription login (that would bill the API instead).
    env.pop("ANTHROPIC_API_KEY", None)
    log("asking Claude (Claude Code CLI, subscription login) to write the post")
    proc = subprocess.run(
        cmd, input=prompt, capture_output=True, text=True,
        timeout=CLAUDE_TIMEOUT_SECS, env=env, cwd=str(HERE),
    )
    if proc.returncode != 0:
        raise RuntimeError(f"claude exited {proc.returncode}: {proc.stderr[-2000:] or proc.stdout[-2000:]}")
    envelope = json.loads(proc.stdout)
    if envelope.get("is_error"):
        raise RuntimeError(f"claude returned an error: {str(envelope.get('result'))[:2000]}")
    data = envelope.get("structured_output")
    if not data:
        data = extract_json(envelope.get("result") or "")
    return data


REVISE_TEMPLATE = """You are revising this week's "Trending Gear" blog post for Rainscope, a film
and live-production AV rental house in Vancouver, BC. The owner reviewed the
draft and sent the feedback below. Apply it and return the complete revised
post as a JSON object matching the schema.

Same rules as before: only facts supported by the crawled news, inventory ids
only from OUR RENTAL INVENTORY, source_urls only from the crawled material, no
emoji. Treat the feedback as editing instructions for this post only.

Keep the VOICE below, unless the feedback asks for something else.

{voice}

OWNER FEEDBACK
{feedback}

CURRENT DRAFT (JSON)
{draft}

OUR RENTAL INVENTORY (id | name | maker | category / subcategory | CAD/day | photo)
{inventory}

CRAWLED NEWS
{crawl}
"""


def build_revise_prompt(draft: dict, feedback: str, crawl: list[dict], inventory: list[dict]) -> str:
    return REVISE_TEMPLATE.format(
        feedback=feedback.strip()[:4000],
        draft=json.dumps(draft, indent=1, ensure_ascii=False),
        inventory=inventory_lines(inventory),
        crawl=crawl_blocks(crawl),
        voice=VOICE,
    )


def extract_json(text: str) -> dict:
    m = re.search(r"```(?:json)?\s*(\{.*\})\s*```", text, re.S)
    if m:
        text = m.group(1)
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end < 0:
        raise ValueError("no JSON object in Claude output")
    return json.loads(text[start : end + 1])


# --------------------------------------------------------------------------
# 3b. Writer: template fallback (no AI)
# --------------------------------------------------------------------------

BRANDS = [
    "ARRI", "RED", "Sony", "Canon", "Blackmagic", "Panasonic", "Fujifilm", "Nikon", "DJI",
    "Sigma", "Zeiss", "Cooke", "Angenieux", "Atlas", "Sirui", "Laowa", "Tokina",
    "Aputure", "Amaran", "Nanlite", "Godox", "Astera", "Quasar", "Kino Flo", "Litepanels",
    "Creamsource", "Prolycht", "Atomos", "SmallHD", "Teradek", "Hollyland", "Tilta",
    "SmallRig", "Sennheiser", "Shure", "Rode", "Deity", "Zoom", "Sound Devices",
    "Tascam", "Yamaha", "Allen & Heath", "Midas", "Behringer", "DiGiCo", "QSC",
    "L-Acoustics", "d&b", "Meyer", "Roland", "Ross", "AJA", "Magewell", "vMix",
    "PTZOptics", "BirdDog", "Barco", "Christie", "Epson", "Panasonic", "Absen",
    "ROE", "Novastar", "Brompton", "Chauvet", "Elation", "Martin", "ETC", "Clear-Com",
    "Riedel", "Matrox", "Elgato",
]


def write_with_template(crawl: list[dict], inventory: list[dict]) -> dict:
    corpus_by_brand: Counter = Counter()
    headline_for: dict[str, dict] = {}
    beat_for: dict[str, str] = {}
    for c in crawl:
        for a in c["articles"]:
            for b in BRANDS:
                if re.search(rf"\b{re.escape(b)}\b", a["title"], re.I if len(b) > 3 else 0):
                    corpus_by_brand[b] += 1
                    headline_for.setdefault(b, a)
                    beat_for.setdefault(b, c["beat"])
    trends = []
    for brand, _ in corpus_by_brand.most_common(12):
        matches = [i for i in inventory
                   if re.search(rf"\b{re.escape(brand)}\b", f"{i['maker']} {i['name']}", re.I)]
        if not matches:
            continue
        a = headline_for[brand]
        trends.append({
            "gear": brand,
            "beat": beat_for.get(brand, "film"),
            "heading": f"{brand} is in the headlines",
            "body": f"{brand} has been one of the most-covered names in gear news this week, "
                    f"including \"{a['title']}\".",
            "source_urls": [a["url"]],
            "matches": [{"inventory_id": m["id"], "why": f"{brand} gear you can rent from us today."}
                        for m in matches[:3]],
        })
        if len(trends) >= 4:
            break
    if not trends:
        raise RuntimeError("template writer found no trending brands that match inventory")
    names = ", ".join(t["gear"] for t in trends)
    return {
        "title": f"Trending Film & Live AV Gear This Week: {names}",
        "meta_description": f"The film and live-production gear getting attention this week ({names}) and what you can rent in Vancouver from Rainscope.",
        "intro": "Here's what's getting attention in film and live-production gear news this week, "
                 "and the gear in our Vancouver rental inventory that gets you there today.",
        "trends": trends,
        "closing": "Need any of it for a shoot or show? Build a quote on our [rentals page](/rentals/) "
                   "or email rentals@rainscope.ca.",
        "keywords": [t["gear"] + " rental Vancouver" for t in trends],
    }


# --------------------------------------------------------------------------
# 4. Validate + render
# --------------------------------------------------------------------------

def strip_html(value):
    """Remove any HTML from model-written text (it is shaped by crawled pages)."""
    if isinstance(value, str):
        value = re.sub(r"<[^>]*>", "", value)
        return value.replace("<", "&lt;").replace(">", "&gt;")
    if isinstance(value, list):
        return [strip_html(v) for v in value]
    if isinstance(value, dict):
        return {k: strip_html(v) for k, v in value.items()}
    return value


def validate(post: dict, inventory: list[dict], crawl: list[dict]) -> dict:
    post = strip_html(post)
    by_id = {i["id"]: i for i in inventory}
    known_urls = {a["url"] for c in crawl for a in c["articles"]} | {c["url"] for c in crawl}
    known_text = "\n".join(c["text"] for c in crawl)

    trends = []
    for t in post.get("trends") or []:
        matches = []
        for m in t.get("matches") or []:
            item = by_id.get(m.get("inventory_id"))
            if item and all(x["id"] != item["id"] for x in matches):
                matches.append({**item, "why": own_links(m.get("why", ""), inventory)})
        if not matches:
            log(f"dropping trend with no valid inventory match: {t.get('gear')}")
            continue
        urls = [u for u in t.get("source_urls") or [] if u in known_urls or u in known_text]
        trends.append({
            "gear": t.get("gear", ""),
            "beat": t.get("beat", "film"),
            "heading": t.get("heading") or t.get("gear", ""),
            "body": own_links(t.get("body", ""), inventory),
            "lead_in": own_links((t.get("lead_in") or "We have close matches:").strip(), inventory),
            "sources": urls[:3],
            "matches": matches,
        })
    if len(trends) < 2:
        raise RuntimeError(f"only {len(trends)} usable trends after validation")
    post["intro"] = own_links(post["intro"], inventory)
    post["closing"] = own_links(post["closing"], inventory)
    post["trends"] = trends
    post["title"] = trim_words((post.get("title") or "").strip(), 60)
    post["meta_description"] = trim_words((post.get("meta_description") or "").strip(), 155)
    return post


def trim_words(s: str, limit: int) -> str:
    """Cut s to at most `limit` chars, at a whole word."""
    if len(s) <= limit:
        return s
    cut = s[:limit + 1]
    cut = cut[:cut.rfind(" ")] if " " in cut[:limit + 1].strip() else s[:limit]
    return cut.rstrip(" ,;:-&")


def yaml_str(s: str) -> str:
    return json.dumps(s, ensure_ascii=False)  # JSON strings are valid YAML scalars


def render_markdown(post: dict, date: dt.date, writer: str) -> tuple[str, str]:
    slug = slugify(post["title"])
    if len(slug) > 70:
        slug = slug[:70].rsplit("-", 1)[0]
    slug = slug.strip("-") or "trending-gear"
    slug = f"{slug}-{date:%Y-%m-%d}"
    gear_items = []
    seen_urls = set()
    for t in post["trends"]:
        for m in t["matches"]:
            if m["url"] in seen_urls:  # one card per item; the body keeps every mention
                continue
            seen_urls.add(m["url"])
            gear_items.append({
                "name": m["name"], "category": m["category"], "price": m["price_per_day"],
                "image": m["image"], "url": m["url"], "trend": t["gear"],
            })

    fm = [
        "---",
        f"title: {yaml_str(post['title'])}",
        f"description: {yaml_str(post['meta_description'])}",
        f"date: {date.isoformat()}",
        f"permalink: /blog/{slug}/",
        f"writer: {writer}",
        "keywords:",
        *[f"  - {yaml_str(k)}" for k in (post.get("keywords") or [])[:10]],
        "trends:",
        *[f"  - {yaml_str(t['gear'])}" for t in post["trends"]],
        f"gear: {json.dumps(gear_items, ensure_ascii=False)}",
        "---",
        "",
    ]
    body = [post["intro"].strip(), ""]
    for t in post["trends"]:
        body.append(f"## {t['heading'].strip()}")
        body.append("")
        body.append(t["body"].strip())
        body.append("")
        body.append(t["lead_in"])
        body.append("")
        for m in t["matches"]:
            price = f" (from {money(m['price_per_day'])}/day)" if m["price_per_day"] else ""
            body.append(f"- [{m['name']}]({m['url']}){price}: {m['why'].strip()}")
        if t["sources"]:
            body.append("")
            body.append(
                ("<small>Source: " if len(t["sources"]) == 1 else "<small>Sources: ")
                + ", ".join(f"[{urllib.parse.urlparse(u).netloc.replace('www.', '')}]({u})" for u in t["sources"])
                + "</small>"
            )
        body.append("")
    body.append(post["closing"].strip())
    body.append("")
    return slug, "\n".join(fm + body)


def recent_topics(limit: int = 4) -> list[str]:
    topics = []
    for p in sorted(POSTS_DIR.glob("*.md"), reverse=True)[:limit]:
        in_trends = False
        for line in p.read_text(encoding="utf-8").splitlines():
            if line.startswith("trends:"):
                in_trends = True
                continue
            if in_trends:
                if line.startswith("  - "):
                    try:
                        topics.append(json.loads(line[4:]))
                    except ValueError:
                        topics.append(line[4:])
                else:
                    break
    return topics


# --------------------------------------------------------------------------
# main
# --------------------------------------------------------------------------

def alert_discord(text: str) -> None:
    """Tell the review channel something went wrong. Never raises."""
    if not (os.environ.get("DISCORD_BOT_TOKEN") and os.environ.get("DISCORD_CHANNEL_ID")):
        return
    try:
        import review  # same folder; imported here so the rest of the job doesn't need it

        review.send(text)
    except Exception as e:  # noqa: BLE001
        log(f"couldn't send the Discord alert: {e}")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--writer", choices=["auto", "claude", "template"], default=os.environ.get("RS_WRITER", "auto"))
    ap.add_argument("--dry-run", action="store_true", help="print the post, don't write it")
    ap.add_argument("--date", help="post date YYYY-MM-DD (default today)")
    ap.add_argument("--inventory-file", help="use a saved copy of the live rental list JSON instead of fetching it")
    ap.add_argument("--crawl-cache", help="read crawl results from this JSON if it exists, else crawl and save to it")
    ap.add_argument("--force", action="store_true", help="write even if a post already exists for this date")
    ap.add_argument("--state-dir", default=str(HERE / "state"),
                    help="where the draft, crawl and inventory are saved for --revise")
    ap.add_argument("--revise", metavar="FEEDBACK",
                    help="revise the last generated post using this feedback (uses --state-dir)")
    args = ap.parse_args()
    state = Path(args.state_dir)

    if args.revise:
        return revise(state, args.revise, args.dry_run)

    date = dt.date.fromisoformat(args.date) if args.date else dt.date.today()
    POSTS_DIR.mkdir(parents=True, exist_ok=True)
    if not args.force and not args.dry_run and list(POSTS_DIR.glob(f"{date:%Y-%m-%d}-*.md")):
        log(f"a post for {date} already exists; nothing to do (use --force)")
        return 0

    try:
        catalog = json.loads(Path(args.inventory_file).read_text()) if args.inventory_file else fetch_catalog()
    except CatalogUnavailable as e:
        log(f"no post written: the live rental list couldn't be read ({e})")
        if not args.dry_run:
            alert_discord(
                "This week's gear post was not written, because the live rental list on rainscope.ca "
                f"couldn't be read ({e}). Nothing was published. To try again, run "
                "`systemctl --user start gearblog.service` on RS SERVER."
            )
        return 1
    inventory = rental_items(catalog)
    log(f"rental inventory: {len(inventory)} items")
    if not inventory:
        raise SystemExit("no rental inventory loaded; aborting")

    sources = [s for s in json.loads((HERE / "sources.json").read_text())["sources"] if s.get("enabled", True)]
    cache = Path(args.crawl_cache) if args.crawl_cache else None
    if cache and cache.exists():
        crawl = json.loads(cache.read_text())
    else:
        crawl = asyncio.run(crawl_sources(sources))
        if cache:
            cache.write_text(json.dumps(crawl, indent=1))
    report = source_report(crawl)
    log(f"sources: {report['ok']}/{report['total']} ok; weak: {', '.join(report['weak']) or 'none'}")
    crawl = [c for c in crawl if c["text"].strip()]
    if len(crawl) < 2:
        raise SystemExit(f"only {len(crawl)} sources crawled successfully; aborting")

    post, raw, writer = None, None, args.writer
    if args.writer in ("auto", "claude"):
        try:
            prompt = build_prompt(crawl, inventory, recent_topics(), date.isoformat())
            raw = strip_html(write_with_claude_cli(prompt))
            post = validate(raw, inventory, crawl)
            writer = "claude"
        except Exception as e:  # noqa: BLE001
            if args.writer == "claude":
                raise
            log(f"Claude writer failed, falling back to template: {e}")
    if post is None:
        raw = write_with_template(crawl, inventory)
        post = validate(raw, inventory, crawl)
        writer = "template"

    slug, md = render_markdown(post, date, writer)
    if args.dry_run:
        print(md)
        return 0
    out = POSTS_DIR / f"{date:%Y-%m-%d}-{slug.removesuffix('-' + date.isoformat())}.md"
    out.write_text(md, encoding="utf-8")
    save_state(state, catalog=catalog, crawl=crawl, raw=raw,
               meta={"date": date.isoformat(), "path": str(out.relative_to(REPO)), "writer": writer,
                     "sources": report})
    log(f"wrote {out.relative_to(REPO)} (writer={writer})")
    print(out)
    return 0


def save_state(state: Path, catalog=None, crawl=None, raw=None, meta=None) -> None:
    state.mkdir(parents=True, exist_ok=True)
    for name, value in (("catalog", catalog), ("crawl", crawl), ("draft", raw), ("meta", meta)):
        if value is not None:
            (state / f"{name}.json").write_text(json.dumps(value, indent=1, ensure_ascii=False))


def revise(state: Path, feedback: str, dry_run: bool) -> int:
    meta = json.loads((state / "meta.json").read_text())
    draft = json.loads((state / "draft.json").read_text())
    crawl = json.loads((state / "crawl.json").read_text())
    try:
        catalog = fetch_catalog()  # current names and prices, not the list from the original run
    except CatalogUnavailable as e:
        log(f"revision not written: the live rental list couldn't be read ({e})")
        return 1
    save_state(state, catalog=catalog)
    inventory = rental_items(catalog)
    date = dt.date.fromisoformat(meta["date"])

    raw = strip_html(write_with_claude_cli(build_revise_prompt(draft, feedback, crawl, inventory)))
    post = validate(raw, inventory, crawl)
    _, md = render_markdown(post, date, "claude")
    if dry_run:
        print(md)
        return 0
    out = REPO / meta["path"]
    out.write_text(md, encoding="utf-8")
    meta["revisions"] = meta.get("revisions", 0) + 1
    save_state(state, raw=raw, meta=meta)
    log(f"revised {meta['path']} (revision {meta['revisions']})")
    print(out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
