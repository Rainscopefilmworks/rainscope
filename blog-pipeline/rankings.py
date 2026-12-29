#!/usr/bin/env python3
"""Weekly Google rank check: where rainscope.ca and competitors rank in Vancouver
for the keywords in competitors.json (SerpApi). Posts a summary to Discord.
Needs SERPAPI_KEY; without it, exits quietly. Two requests (pages) per keyword.
Usage: rankings.py [--dry-run]"""
from __future__ import annotations
import json, os, sys, urllib.parse, urllib.request
from pathlib import Path
from urllib.parse import urlparse

HERE = Path(__file__).parent
STATE = HERE / "state"


def host(u: str) -> str:
    h = urlparse(u).netloc.lower()
    return h[4:] if h.startswith("www.") else h


PAGES = 2  # Google returns only ~7-10 organic results per request (num is ignored), so fetch 2 pages


def search(q: str) -> list[dict]:
    out: list[dict] = []
    for page in range(PAGES):
        qs = urllib.parse.urlencode({"engine": "google", "q": q, "location": "Vancouver, British Columbia, Canada",
                                     "google_domain": "google.ca", "gl": "ca", "hl": "en", "start": page * 10,
                                     "api_key": os.environ["SERPAPI_KEY"]})
        with urllib.request.urlopen(f"https://serpapi.com/search.json?{qs}", timeout=60) as r:
            out += json.loads(r.read()).get("organic_results", [])
    return out


def main() -> int:
    dry = "--dry-run" in sys.argv
    if not os.environ.get("SERPAPI_KEY"):
        print("SERPAPI_KEY not set, skipping rank check")
        return 0
    cfg = json.loads((HERE / "competitors.json").read_text())
    me = {cfg["me"]["domain"], *cfg["me"].get("alt_domains", [])}
    rivals = {c["domain"]: c["name"] for c in cfg["competitors"] if c.get("domain")}
    by_name = [(c["match"].lower(), c["name"]) for c in cfg["competitors"] if c.get("match")]
    large = {c["name"] for c in cfg["competitors"] if c.get("tier") == "large"}
    lines, seen = [], {}
    for line, kws in cfg["keywords"].items():
        lines.append(f"**{line.title()}**")
        for kw in kws:
            res = search(kw)
            pos = {}
            for i, r in enumerate(res, 1):
                h = host(r.get("link", ""))
                key = "me" if h in me else rivals.get(h)
                if not key:
                    blob = " ".join(str(r.get(k, "")) for k in ("title", "link", "snippet")).lower()
                    key = next((n for m, n in by_name if m in blob), None)
                if key and key not in pos:
                    pos[key] = i
            seen[kw] = pos
            mine = pos.get("me")
            others = ", ".join(f"{n}{' (large)' if n in large else ''} #{p}" for n, p in sorted(pos.items(), key=lambda x: x[1]) if n != "me")
            lines.append(f"• {kw}: us {'#'+str(mine) if mine else f'not in first {PAGES} pages'}" + (f" | {others}" if others else ""))
    prev_p = STATE / "rankings.json"
    prev = json.loads(prev_p.read_text()) if prev_p.exists() else {}
    moves = []
    for kw, pos in seen.items():
        a, b = prev.get(kw, {}).get("me"), pos.get("me")
        if a and b and a != b:
            moves.append(f"{kw}: #{a} -> #{b}")
        elif b and not a and kw in prev:
            moves.append(f"{kw}: now #{b} (was unranked)")
    text = "📈 Weekly Google rankings (Vancouver)\n" + "\n".join(lines)
    if moves:
        text += "\n\nChanges since last week: " + "; ".join(moves)
    if dry:
        print(text); return 0
    STATE.mkdir(exist_ok=True)
    prev_p.write_text(json.dumps(seen, indent=1))
    sys.path.insert(0, str(HERE))
    import review
    review.send(text[:1990])
    return 0


if __name__ == "__main__":
    sys.exit(main())
