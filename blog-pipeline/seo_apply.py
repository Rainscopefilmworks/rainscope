#!/usr/bin/env python3
"""
Applies the non-repo half of an approved SEO audit: Sanity copy edits and
Cloudflare redirect rules. Every change is validated against a narrow
allow-list and returns an undo record, so one approval applies it all and one
"undo" puts it back.

Settings (blog-pipeline/.env):
  SANITY_WRITE_TOKEN     Sanity API token with Editor (write) access
  SANITY_PROJECT_ID      default k47oax4e   (matches sanity.config.json)
  SANITY_DATASET         default production
  CLOUDFLARE_API_TOKEN   token with Zone > Zone Read and Zone > Single Redirect (Rulesets) Edit
"""

from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request

SANITY_PROJECT = os.environ.get("SANITY_PROJECT_ID", "k47oax4e")
SANITY_DATASET = os.environ.get("SANITY_DATASET", "production")
SANITY_API = f"https://{SANITY_PROJECT}.api.sanity.io/v2024-01-01"
CF_API = "https://api.cloudflare.com/client/v4"
UA = "rainscope-seo-apply/1.0 (+https://rainscope.ca)"

SANITY_TYPES = {"page", "siteSettings"}  # the only documents the audit may edit
MAX_VALUE = 800
PATH_RE = re.compile(r'^[A-Za-z]\w*(?:\.[A-Za-z]\w*|\[\w+=="[^"\]]+"\]|\[\d+\])*$')
SEG_RE = re.compile(r'([A-Za-z]\w*)|\[(\w+)=="([^"\]]+)"\]|\[(\d+)\]')
REDIRECT_DOMAINS = ("rainscope.ca", "rainscopefilmworks.com")
TARGET_ORIGIN = "https://rainscope.ca"


class ApplyError(RuntimeError):
    pass


def _http(method: str, url: str, token: str, body: dict | None = None) -> dict:
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method, headers={
        "Authorization": f"Bearer {token}", "Content-Type": "application/json", "User-Agent": UA})
    try:
        with urllib.request.urlopen(req, timeout=30) as res:
            raw = res.read()
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        raise ApplyError(f"{method} {url.split('?')[0]} -> {e.code}: {e.read()[:400]!r}") from None


def configured() -> dict:
    return {"sanity": bool(os.environ.get("SANITY_WRITE_TOKEN")),
            "cloudflare": bool(os.environ.get("CLOUDFLARE_API_TOKEN"))}


# ---------------------------------------------------------------- Sanity

def _sanity(method: str, path: str, body: dict | None = None) -> dict:
    tok = os.environ.get("SANITY_WRITE_TOKEN")
    if not tok:
        raise ApplyError("SANITY_WRITE_TOKEN is not set in blog-pipeline/.env")
    return _http(method, SANITY_API + path, tok, body)


def _walk(doc, path: str):
    """Resolve a path like panels[id=="live"].subtitle to (container, key, patch_path)."""
    cur, out, container, key = doc, [], None, None
    for m in SEG_RE.finditer(path):
        name, ffield, fval, idx = m.groups()
        container = cur
        if name:
            key = name
            cur = cur.get(name) if isinstance(cur, dict) else None
            out.append(("." if out else "") + name)
        else:
            if not isinstance(cur, list):
                raise ApplyError(f"{path}: not an array")
            if ffield:
                hits = [i for i, x in enumerate(cur) if isinstance(x, dict) and x.get(ffield) == fval]
                if len(hits) != 1:
                    raise ApplyError(f"{path}: {len(hits)} items match {ffield}=={fval!r}")
                i = hits[0]
            else:
                i = int(idx)
            if i >= len(cur):
                raise ApplyError(f"{path}: index out of range")
            key, cur = i, cur[i]
            out.append(f"[{i}]")
    return container, key, "".join(out)


def check_sanity_edit(e: dict) -> None:
    doc = e.get("doc") or {}
    if doc.get("type") not in SANITY_TYPES:
        raise ApplyError(f"edits to '{doc.get('type')}' documents are not allowed")
    if doc["type"] == "page" and not doc.get("slug"):
        raise ApplyError("page edits need a slug")
    path, value = e.get("path", ""), e.get("value")
    if not PATH_RE.match(path) or path.startswith("_"):
        raise ApplyError(f"bad field path {path!r}")
    if not isinstance(value, str) or not value.strip() or len(value) > MAX_VALUE:
        raise ApplyError(f"{path}: value must be non-empty text under {MAX_VALUE} characters")


def apply_sanity(edits: list[dict]) -> tuple[list[str], list[dict]]:
    """Patch text fields on the published document (and its draft, if one exists)."""
    lines, undo = [], []
    try:
        for e in edits:
            check_sanity_edit(e)
            doc = e["doc"]
            q = '*[_type==$t && ($s=="" || slug==$s)]'
            url = "/data/query/%s?perspective=raw&query=%s&$t=%s&$s=%s" % (
                SANITY_DATASET, urllib.parse.quote(q), urllib.parse.quote(json.dumps(doc["type"])),
                urllib.parse.quote(json.dumps(doc.get("slug", ""))))
            docs = _sanity("GET", url).get("result") or []
            published = [d for d in docs if not d["_id"].startswith("drafts.")]
            if len(published) != 1:
                raise ApplyError(f"expected one {doc['type']} {doc.get('slug', '')}, found {len(published)}")
            pub = published[0]
            targets = [pub] + [d for d in docs if d["_id"] == "drafts." + pub["_id"]]
            plan = []
            for t in targets:  # each document keeps its own previous value for undo
                try:
                    container, key, patch_path = _walk(t, e["path"])
                except ApplyError:
                    if t is pub:
                        raise
                    continue  # draft has a different shape; leave it alone
                prev = container.get(key) if isinstance(container, dict) else container[key]
                if prev is not None and not isinstance(prev, str):
                    raise ApplyError(f"{e['path']} is not a text field")
                plan.append((t["_id"], patch_path, prev))
            for tid, patch_path, prev in plan:
                _sanity("POST", f"/data/mutate/{SANITY_DATASET}",
                        {"mutations": [{"patch": {"id": tid, "set": {patch_path: e["value"]}}}]})
                undo.append({"id": tid, "path": patch_path, "old": prev})
            lines.append(f"Sanity {doc['type']}{' ' + doc['slug'] if doc.get('slug') else ''} · {e['path']}")
    except Exception as exc:
        exc.group, exc.leftover = "sanity", undo_sanity(undo)  # type: ignore[attr-defined]
        raise
    return lines, undo


def undo_sanity(undo: list[dict]) -> list[dict]:
    """Revert what we can; returns the records that could not be reverted (for a retry)."""
    left = []
    for u in reversed(undo):
        patch = {"id": u["id"], "set": {u["path"]: u["old"]}} if u["old"] is not None \
            else {"id": u["id"], "unset": [u["path"]]}
        try:
            _sanity("POST", f"/data/mutate/{SANITY_DATASET}", {"mutations": [{"patch": patch}]})
        except Exception:  # noqa: BLE001
            left.append(u)
    return left[::-1]


# ---------------------------------------------------------------- Cloudflare

def _cf(method: str, path: str, body: dict | None = None) -> dict:
    tok = os.environ.get("CLOUDFLARE_API_TOKEN")
    if not tok:
        raise ApplyError("CLOUDFLARE_API_TOKEN is not set in blog-pipeline/.env")
    out = _http(method, CF_API + path, tok, body)
    if out.get("success") is False:
        raise ApplyError(f"Cloudflare {path}: {out.get('errors')}")
    return out


def _zone_for(host: str) -> str:
    parts = host.split(".")
    for i in range(len(parts) - 1):
        name = ".".join(parts[i:])
        res = _cf("GET", "/zones?name=" + urllib.parse.quote(name)).get("result") or []
        if res:
            return res[0]["id"]
    raise ApplyError(f"no Cloudflare zone found for {host}")


def check_redirect(r: dict) -> None:
    host = (r.get("from_host") or "").lower()
    ok = re.fullmatch(r"[a-z0-9.-]+", host) and any(host == d or host.endswith("." + d) for d in REDIRECT_DOMAINS)
    if not ok or host == "rainscope.ca":
        raise ApplyError(f"redirect from {host!r} is not allowed")


def apply_redirects(redirects: list[dict]) -> tuple[list[str], list[dict]]:
    """Add 'whole host -> https://rainscope.ca (same path)' redirect rules, one per host."""
    lines, undo = [], []
    try:
        for r in redirects:
            check_redirect(r)
            host = r["from_host"].lower()
            zone = _zone_for(host)
            desc = f"seo-audit: {host} -> {TARGET_ORIGIN}"
            rule = {"action": "redirect", "description": desc, "enabled": True,
                    "expression": f'(http.host eq "{host}")',
                    "action_parameters": {"from_value": {
                        "status_code": 301, "preserve_query_string": True,
                        "target_url": {"expression": f'concat("{TARGET_ORIGIN}", http.request.uri.path)'}}}}
            phase = "http_request_dynamic_redirect"
            try:
                rs = _cf("GET", f"/zones/{zone}/rulesets/phases/{phase}/entrypoint")["result"]
            except ApplyError as e:
                if "-> 404" not in str(e):
                    raise
                rs = _cf("PUT", f"/zones/{zone}/rulesets/phases/{phase}/entrypoint",
                         {"rules": [rule]})["result"]
                new = [x for x in rs["rules"] if x.get("description") == desc]
                undo.append({"zone": zone, "ruleset": rs["id"], "rule": new[0]["id"]})
                lines.append(f"Cloudflare redirect {host} -> {TARGET_ORIGIN}")
                continue
            if any(x.get("description") == desc for x in rs.get("rules", [])):
                lines.append(f"Cloudflare redirect {host} already exists")
                continue
            rs = _cf("POST", f"/zones/{zone}/rulesets/{rs['id']}/rules", rule)["result"]
            new = [x for x in rs["rules"] if x.get("description") == desc]
            undo.append({"zone": zone, "ruleset": rs["id"], "rule": new[0]["id"]})
            lines.append(f"Cloudflare redirect {host} -> {TARGET_ORIGIN}")
    except Exception as exc:
        exc.group, exc.leftover = "redirects", undo_redirects(undo)  # type: ignore[attr-defined]
        raise
    return lines, undo


def undo_redirects(undo: list[dict]) -> list[dict]:
    left = []
    for u in reversed(undo):
        try:
            _cf("DELETE", f"/zones/{u['zone']}/rulesets/{u['ruleset']}/rules/{u['rule']}")
        except Exception:  # noqa: BLE001
            left.append(u)
    return left[::-1]
