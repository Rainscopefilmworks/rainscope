"""Tests for gear_blog.py. No network: urlopen and time.sleep are patched.

Run from the repo root:
  python3 -m unittest discover -s blog-pipeline -p 'test_*.py'
"""

from __future__ import annotations

import io
import json
import os
import re
import sys
import tempfile
import unittest
import urllib.error
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import gear_blog as gb  # noqa: E402
import review  # noqa: E402


def live_item(i: int, **over) -> dict:
    base = {
        "slug": f"item-{i}",
        "name": f"Item {i}",
        "maker": "Acme",
        "department": "Lighting",
        "departmentSlug": "lighting",
        "subcategory": "LEDs",
        "priceOnRequest": False,
        "dayCents": 1000 + i,
        "imageUrl": f"/api/app/website/photo/item-{i}",
    }
    base.update(over)
    return base


def live_catalog(n: int = 60, **over) -> dict:
    return {"source": "app", "items": [live_item(i) for i in range(n)], "groups": [], **over}


class FakeResponse:
    def __init__(self, body, status: int = 200):
        self.body = body if isinstance(body, bytes) else json.dumps(body).encode()
        self.status = status

    def getcode(self):
        return self.status

    def read(self):
        return self.body

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


def http_error(code: int) -> urllib.error.HTTPError:
    return urllib.error.HTTPError(gb.CATALOG_URL, code, "err", {}, io.BytesIO(b'{"error":"x"}'))


class CatalogTestCase(unittest.TestCase):
    def setUp(self):
        min_items = mock.patch.object(gb, "MIN_ITEMS", 50)
        min_items.start()
        self.addCleanup(min_items.stop)
        sleep = mock.patch("gear_blog.time.sleep")
        self.sleep = sleep.start()
        self.addCleanup(sleep.stop)


class RentalItemsTests(unittest.TestCase):
    def test_live_shape_maps_to_inventory_fields(self):
        cat = {"source": "app", "items": [live_item(1, slug="sony-fx6", name="Sony FX6", maker="Sony",
                                                   department="Video & Monitoring",
                                                   departmentSlug="video-and-monitoring",
                                                   subcategory="Cameras", dayCents=15000,
                                                   imageUrl="/api/app/website/photo/sony-fx6")],
               "groups": []}
        (item,) = gb.rental_items(cat)
        self.assertEqual(item["id"], "sony-fx6")
        self.assertEqual(item["name"], "Sony FX6")
        self.assertEqual(item["maker"], "Sony")
        self.assertEqual(item["category"], "Video & Monitoring")
        self.assertEqual(item["subcategory"], "Cameras")
        self.assertEqual(item["price_per_day"], 150.0)
        self.assertEqual(item["image"], "https://rainscope.ca/api/app/website/photo/sony-fx6?w=800")
        self.assertEqual(item["url"], "/rentals/video-and-monitoring/sony-fx6/")

    def test_photo_with_query_is_kept_as_is(self):
        cat = {"items": [live_item(1, imageUrl="/api/app/website/photo/x?w=400")], "groups": []}
        self.assertEqual(gb.rental_items(cat)[0]["image"], "https://rainscope.ca/api/app/website/photo/x?w=400")

    def test_other_photo_path_is_only_made_absolute(self):
        cat = {"items": [live_item(1, imageUrl="/assets/rentals/a.jpg")], "groups": []}
        self.assertEqual(gb.rental_items(cat)[0]["image"], "https://rainscope.ca/assets/rentals/a.jpg")

    def test_option_of_a_group_with_a_photo_uses_the_group_photo(self):
        cat = {
            "items": [live_item(1, slug="video-tripod", name="Video Tripod", imageUrl=None)],
            "groups": [{"slug": "tripod", "name": "Tripod", "imageUrl": "/api/app/website/photo/video-tripod",
                        "options": [{"slug": "video-tripod", "label": "Medium Duty Video"}]}],
        }
        self.assertEqual(gb.rental_items(cat)[0]["image"],
                         "https://rainscope.ca/api/app/website/photo/video-tripod?w=800")

    def test_own_photo_beats_group_photo(self):
        cat = {
            "items": [live_item(1, slug="a", name="A Thing", imageUrl="/api/app/website/photo/own")],
            "groups": [{"slug": "g", "name": "G", "imageUrl": "/api/app/website/photo/group",
                        "options": [{"slug": "a", "label": "A"}]}],
        }
        self.assertEqual(gb.rental_items(cat)[0]["image"], "https://rainscope.ca/api/app/website/photo/own?w=800")

    def test_no_photo_anywhere_is_empty_string(self):
        cat = {"items": [live_item(1, imageUrl=None)], "groups": []}
        self.assertEqual(gb.rental_items(cat)[0]["image"], "")

    def test_price_on_request_has_no_price(self):
        cat = {"items": [live_item(1, priceOnRequest=True, dayCents=5000)], "groups": []}
        self.assertIsNone(gb.rental_items(cat)[0]["price_per_day"])

    def test_zero_or_missing_day_price_has_no_price(self):
        cat = {"items": [live_item(1, dayCents=0), live_item(2, dayCents=None)], "groups": []}
        self.assertEqual([i["price_per_day"] for i in gb.rental_items(cat)], [None, None])

    def test_generic_and_null_maker_and_null_subcategory_are_empty(self):
        cat = {"items": [live_item(1, maker="Generic", subcategory=None),
                         live_item(2, maker=None)], "groups": []}
        a, b = gb.rental_items(cat)
        self.assertEqual((a["maker"], a["subcategory"]), ("", ""))
        self.assertEqual(b["maker"], "")

    def test_items_missing_slug_name_or_department_are_skipped(self):
        cat = {"items": [live_item(1, slug=None), live_item(2, name=""), live_item(3, departmentSlug=None),
                         live_item(4)], "groups": []}
        self.assertEqual([i["id"] for i in gb.rental_items(cat)], ["item-4"])

    def test_sorted_by_name(self):
        cat = {"items": [live_item(1, name="zeta"), live_item(2, name="Alpha")], "groups": []}
        self.assertEqual([i["name"] for i in gb.rental_items(cat)], ["Alpha", "zeta"])


class MoneyTests(unittest.TestCase):
    def test_whole_dollars_have_no_cents(self):
        self.assertEqual(gb.money(30), "$30")
        self.assertEqual(gb.money(30.0), "$30")

    def test_fractions_show_two_decimals(self):
        self.assertEqual(gb.money(2.5), "$2.50")
        self.assertEqual(gb.money(0.5), "$0.50")


class FetchCatalogTests(CatalogTestCase):
    def test_url_user_agent_and_timeout(self):
        with mock.patch("gear_blog.urllib.request.urlopen", return_value=FakeResponse(live_catalog())) as op:
            gb.fetch_catalog()
        req = op.call_args.args[0]
        self.assertEqual(req.full_url, "https://rainscope.ca/api/rentals/catalog")
        self.assertEqual(req.get_header("User-agent"), "rainscope-gear-blog/1.0 (+https://rainscope.ca)")
        self.assertEqual(op.call_args.kwargs["timeout"], 60)

    def test_retries_then_succeeds(self):
        good = live_catalog()
        with mock.patch("gear_blog.urllib.request.urlopen",
                        side_effect=[http_error(502), FakeResponse(good)]) as op:
            self.assertEqual(gb.fetch_catalog(), good)
        self.assertEqual(op.call_count, 2)
        self.sleep.assert_called_once_with(30)

    def test_502_on_every_try_raises_after_all_waits(self):
        with mock.patch("gear_blog.urllib.request.urlopen", side_effect=http_error(502)) as op:
            with self.assertRaises(gb.CatalogUnavailable) as cm:
                gb.fetch_catalog()
        self.assertIn("502", str(cm.exception))
        self.assertEqual(op.call_count, 4)
        self.assertEqual([c.args[0] for c in self.sleep.call_args_list], [30, 120, 300])

    def test_wrong_source_is_refused_after_all_retries(self):
        bad = FakeResponse(live_catalog(source="cache"))
        with mock.patch("gear_blog.urllib.request.urlopen", return_value=bad) as op:
            with self.assertRaises(gb.CatalogUnavailable) as cm:
                gb.fetch_catalog()
        self.assertIn("cache", str(cm.exception))
        self.assertEqual(op.call_count, 4)

    def test_too_few_items_is_refused_after_all_retries(self):
        with mock.patch("gear_blog.urllib.request.urlopen", return_value=FakeResponse(live_catalog(10))) as op:
            with self.assertRaises(gb.CatalogUnavailable) as cm:
                gb.fetch_catalog()
        self.assertIn("10", str(cm.exception))
        self.assertEqual(op.call_count, 4)

    def test_not_json_is_refused(self):
        with mock.patch("gear_blog.urllib.request.urlopen", return_value=FakeResponse(b"<html>")):
            with self.assertRaises(gb.CatalogUnavailable):
                gb.fetch_catalog()

    def test_min_items_comes_from_setting(self):
        with mock.patch.object(gb, "MIN_ITEMS", 5), \
                mock.patch("gear_blog.urllib.request.urlopen", return_value=FakeResponse(live_catalog(6))) as op:
            self.assertEqual(len(gb.fetch_catalog()["items"]), 6)
        self.assertEqual(op.call_count, 1)


class MainTests(CatalogTestCase):
    def setUp(self):
        super().setUp()
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.posts = Path(tmp.name) / "posts"
        self.posts.mkdir()
        self.state = Path(tmp.name) / "state"
        for p in [mock.patch.object(gb, "POSTS_DIR", self.posts)]:
            p.start()
            self.addCleanup(p.stop)

    def run_main(self, *extra) -> int:
        argv = ["gear_blog.py", "--date", "2027-01-04", "--state-dir", str(self.state), *extra]
        with mock.patch.object(sys, "argv", argv):
            return gb.main()

    def test_unreadable_live_list_exits_1_alerts_once_writes_nothing_and_skips_crawl(self):
        with mock.patch("gear_blog.urllib.request.urlopen", side_effect=http_error(502)), \
                mock.patch.object(gb, "alert_discord") as alert, \
                mock.patch.object(gb, "crawl_sources") as crawl:
            rc = self.run_main()
        self.assertEqual(rc, 1)
        alert.assert_called_once()
        crawl.assert_not_called()
        self.assertEqual(list(self.posts.iterdir()), [])
        self.assertFalse(self.state.exists())
        text = alert.call_args.args[0]
        self.assertIn("rainscope.ca", text)
        self.assertIn("502", text)
        self.assertIn("Nothing was published", text)
        self.assertIn("systemctl --user start gearblog.service", text)
        self.assertIn("RS SERVER", text)

    def test_dry_run_sends_no_alert(self):
        with mock.patch("gear_blog.urllib.request.urlopen", side_effect=http_error(502)), \
                mock.patch.object(gb, "alert_discord") as alert:
            rc = self.run_main("--dry-run")
        self.assertEqual(rc, 1)
        alert.assert_not_called()
        self.assertEqual(list(self.posts.iterdir()), [])


class AlertTests(unittest.TestCase):
    def test_sends_through_review_when_discord_is_configured(self):
        env = {"DISCORD_BOT_TOKEN": "t", "DISCORD_CHANNEL_ID": "c"}
        with mock.patch.dict(os.environ, env, clear=False), mock.patch.object(review, "send") as send:
            gb.alert_discord("hello")
        send.assert_called_once_with("hello")

    def test_does_nothing_without_discord_settings(self):
        env = {k: v for k, v in os.environ.items() if k not in ("DISCORD_BOT_TOKEN", "DISCORD_CHANNEL_ID")}
        with mock.patch.dict(os.environ, env, clear=True), mock.patch.object(review, "send") as send:
            gb.alert_discord("hello")
        send.assert_not_called()

    def test_never_raises(self):
        env = {"DISCORD_BOT_TOKEN": "t", "DISCORD_CHANNEL_ID": "c"}
        with mock.patch.dict(os.environ, env, clear=False), \
                mock.patch.object(review, "send", side_effect=RuntimeError("Discord down")):
            gb.alert_discord("hello")  # must not raise


class OwnLinksTests(unittest.TestCase):
    INV = [{"url": "/rentals/grip/sand-bag-25lbs/"}]

    def fix(self, text):
        return gb.own_links(text, self.INV)

    def test_home_page_forms_become_rentals(self):
        for target in ["https://rainscope.ca", "https://rainscope.ca/", "https://www.rainscope.ca/",
                       "http://rainscope.ca", "http://www.rainscope.ca/", "/"]:
            with self.subTest(target=target):
                self.assertEqual(self.fix(f"[Browse]({target})"), "[Browse](/rentals/)")

    def test_home_links_with_fragment_or_query_are_left_alone(self):
        for target in ["/#contact", "https://rainscope.ca/#contact", "https://www.rainscope.ca/?x=1",
                       "http://rainscope.ca#contact"]:
            with self.subTest(target=target):
                text = f"[Contact]({target})"
                self.assertEqual(self.fix(text), text)

    def test_rentals_addresses_become_rentals(self):
        for target in ["/rentals/", "/rentals/?q=Foo%20Bar", "/rentals/grip/", "https://rainscope.ca/rentals/?q=x"]:
            with self.subTest(target=target):
                self.assertEqual(self.fix(f"[x]({target})"), "[x](/rentals/)")

    def test_absolute_item_url_becomes_relative_item_url(self):
        self.assertEqual(self.fix("[Sand bag](https://rainscope.ca/rentals/grip/sand-bag-25lbs/)"),
                         "[Sand bag](/rentals/grip/sand-bag-25lbs/)")

    def test_relative_item_url_is_kept(self):
        self.assertEqual(self.fix("[Sand bag](/rentals/grip/sand-bag-25lbs/)"),
                         "[Sand bag](/rentals/grip/sand-bag-25lbs/)")

    def test_other_links_are_left_alone(self):
        for text in ["[Live](/live/)", "[News](https://example.com/rentals/)",
                     "[Live](https://rainscope.ca/live/)", "[Film](/filmworks/)"]:
            with self.subTest(text=text):
                self.assertEqual(self.fix(text), text)

    def test_link_text_is_never_touched(self):
        self.assertEqual(self.fix("[Rainscope at https://rainscope.ca](https://rainscope.ca)"),
                         "[Rainscope at https://rainscope.ca](/rentals/)")

    def test_text_without_links_is_unchanged(self):
        s = "Plain text with https://rainscope.ca mentioned and a / slash."
        self.assertEqual(self.fix(s), s)


def sample_crawl() -> list[dict]:
    return [
        {"name": "A", "url": "https://a.example", "beat": "film", "text": "Teradek launches a thing " * 20,
         "articles": [{"title": "Teradek launches Bolt 300", "url": "https://a.example/bolt"}]},
        {"name": "B", "url": "https://b.example", "beat": "live", "text": "Sony news " * 20,
         "articles": [{"title": "Sony news roundup", "url": "https://b.example/sony"}]},
    ]


def sample_inventory() -> list[dict]:
    return [
        {"id": "bolt-300", "name": "Bolt 300 1:1 kit", "maker": "Teradek", "category": "Wireless",
         "subcategory": "", "price_per_day": 75.0, "image": "", "url": "/rentals/wireless/bolt-300/"},
        {"id": "fx6", "name": "FX6", "maker": "Sony", "category": "Cameras", "subcategory": "",
         "price_per_day": 150.0, "image": "", "url": "/rentals/cameras/fx6/"},
        {"id": "sq", "name": "Sandbag", "maker": "", "category": "Grip", "subcategory": "",
         "price_per_day": 2.5, "image": "", "url": "/rentals/grip/sandbag/"},
    ]


def draft(trends: list[dict], intro="Intro [site](https://rainscope.ca).", closing="Close [go](https://rainscope.ca)."):
    return {
        "title": "Gear this week", "meta_description": "Desc", "intro": intro,
        "trends": trends, "closing": closing, "keywords": ["k"],
    }


def trend(gear: str, matches: list[tuple[str, str]], body: str = "Body text.") -> dict:
    return {"gear": gear, "beat": "film", "heading": gear, "body": body, "source_urls": [],
            "matches": [{"inventory_id": i, "why": w} for i, w in matches]}


class InventoryLinesTests(unittest.TestCase):
    def test_line_format_has_maker_category_price_and_photo(self):
        inv = [
            {"id": "fx6", "name": "FX6", "maker": "Sony", "category": "Cameras", "subcategory": "Video",
             "price_per_day": 150.0, "image": "https://x/y.jpg", "url": "/u/"},
            {"id": "sq", "name": "Sandbag", "maker": "", "category": "Grip", "subcategory": "",
             "price_per_day": 2.5, "image": "", "url": "/v/"},
            {"id": "poa", "name": "Special", "maker": "", "category": "Grip", "subcategory": "",
             "price_per_day": None, "image": "", "url": "/w/"},
        ]
        self.assertEqual(gb.inventory_lines(inv).splitlines(), [
            "fx6 | FX6 | Sony | Cameras / Video | $150 | photo",
            "sq | Sandbag | - | Grip | $2.50 | -",
            "poa | Special | - | Grip | - | -",
        ])

    def test_prompts_describe_the_new_columns(self):
        self.assertIn("id | name | maker | category / subcategory | CAD/day | photo", gb.PROMPT_TEMPLATE)
        self.assertIn("id | name | maker | category / subcategory | CAD/day | photo", gb.REVISE_TEMPLATE)

    def test_prompt_tells_the_model_how_to_link(self):
        self.assertIn("[text](/rentals/)", gb.PROMPT_TEMPLATE)

    def test_both_prompts_carry_the_voice(self):
        prompt = gb.build_prompt(sample_crawl(), sample_inventory(), [], "2027-01-04")
        revise = gb.build_revise_prompt(draft([]), "Shorter", sample_crawl(), sample_inventory())
        self.assertIn(gb.VOICE, prompt)
        self.assertIn(gb.VOICE, revise)


class TemplateWriterTests(unittest.TestCase):
    def test_brand_is_matched_against_maker_too(self):
        out = gb.write_with_template(sample_crawl(), sample_inventory())
        ids = [m["inventory_id"] for t in out["trends"] for m in t["matches"]]
        self.assertIn("bolt-300", ids)


class ValidateAndRenderTests(unittest.TestCase):
    def test_validate_uses_item_url_and_rewrites_own_links(self):
        d = draft([
            trend("Teradek", [("bolt-300", "See [ours](https://rainscope.ca/rentals/wireless/bolt-300/)")],
                  body="Read [rentals](/rentals/?q=Bolt) today."),
            trend("Sony", [("fx6", "Try [ours](https://www.rainscope.ca/)")]),
        ])
        out = gb.validate(d, sample_inventory(), sample_crawl())
        first, second = out["trends"]
        self.assertEqual(first["matches"][0]["url"], "/rentals/wireless/bolt-300/")
        self.assertEqual(first["matches"][0]["why"], "See [ours](/rentals/wireless/bolt-300/)")
        self.assertEqual(first["body"], "Read [rentals](/rentals/) today.")
        self.assertEqual(second["matches"][0]["why"], "Try [ours](/rentals/)")
        self.assertEqual(out["intro"], "Intro [site](/rentals/).")
        self.assertEqual(out["closing"], "Close [go](/rentals/).")

    def test_duplicate_cards_are_dropped_but_both_bullets_kept(self):
        d = draft([
            trend("Teradek", [("bolt-300", "one")]),
            trend("Sony", [("bolt-300", "two"), ("fx6", "three")]),
        ])
        post = gb.validate(d, sample_inventory(), sample_crawl())
        md = gb.render_markdown(post, gb.dt.date(2027, 1, 4), "claude")[1]
        gear = json.loads(re.search(r"^gear: (.*)$", md, re.M).group(1))
        self.assertEqual([g["url"] for g in gear], ["/rentals/wireless/bolt-300/", "/rentals/cameras/fx6/"])
        self.assertEqual(gear[0]["trend"], "Teradek")  # first card wins
        self.assertEqual(md.count("- [Bolt 300 1:1 kit](/rentals/wireless/bolt-300/)"), 2)

    def test_bullets_show_cents_and_item_urls(self):
        d = draft([trend("Teradek", [("bolt-300", "w")]), trend("Grip", [("sq", "x")])])
        post = gb.validate(d, sample_inventory(), sample_crawl())
        md = gb.render_markdown(post, gb.dt.date(2027, 1, 4), "claude")[1]
        self.assertIn("- [Sandbag](/rentals/grip/sandbag/) (from $2.50/day): x", md)
        self.assertNotIn("?q=", md)

    def test_lead_in_is_rendered_before_the_bullets(self):
        d = draft([trend("Teradek", [("bolt-300", "w")]), trend("Grip", [("sq", "x")])])
        d["trends"][0]["lead_in"] = "Here's a close match:"
        post = gb.validate(d, sample_inventory(), sample_crawl())
        md = gb.render_markdown(post, gb.dt.date(2027, 1, 4), "claude")[1]
        self.assertIn("Here's a close match:\n\n- [Bolt 300 1:1 kit]", md)
        self.assertNotIn("**Rent the closest match from Rainscope:**", md)

    def test_lead_in_own_links_are_rewritten_like_body(self):
        d = draft([trend("Teradek", [("bolt-300", "w")]), trend("Grip", [("sq", "x")])])
        d["trends"][0]["lead_in"] = "See [rentals](https://rainscope.ca/) today:"
        d["trends"][1]["lead_in"] = "Old page [here](https://rainscope.ca/rentals/old-thing/):"
        post = gb.validate(d, sample_inventory(), sample_crawl())
        self.assertEqual(post["trends"][0]["lead_in"], "See [rentals](/rentals/) today:")
        self.assertEqual(post["trends"][1]["lead_in"], "Old page [here](/rentals/):")

    def test_missing_lead_in_falls_back_to_default(self):
        d = draft([trend("Teradek", [("bolt-300", "w")]), trend("Grip", [("sq", "x")])])
        post = gb.validate(d, sample_inventory(), sample_crawl())
        self.assertEqual([t["lead_in"] for t in post["trends"]], ["We have close matches:"] * 2)
        md = gb.render_markdown(post, gb.dt.date(2027, 1, 4), "claude")[1]
        self.assertIn("We have close matches:\n\n- [Bolt 300 1:1 kit]", md)


class ReviseTests(CatalogTestCase):
    def setUp(self):
        super().setUp()
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.state = Path(tmp.name)
        old = live_catalog(60)
        old["items"][0]["name"] = "Old Name"
        (self.state / "catalog.json").write_text(json.dumps(old))
        (self.state / "meta.json").write_text(json.dumps(
            {"date": "2027-01-04", "path": "blog/posts/2027-01-04-x.md", "writer": "claude"}))
        (self.state / "draft.json").write_text(json.dumps(draft([trend("Teradek", [("bolt-300", "w")])])))
        (self.state / "crawl.json").write_text(json.dumps(sample_crawl()))

    def test_revise_uses_the_fresh_live_list_and_saves_it(self):
        fresh = live_catalog(60)
        fresh["items"][0]["name"] = "New Name"
        fresh["items"][0]["slug"] = "new-name"
        captured = {}

        def fake_claude(prompt):
            captured["prompt"] = prompt
            return draft([trend("Teradek", [("new-name", "w")]), trend("Lights", [("item-1", "x")])])

        with mock.patch.object(gb, "fetch_catalog", return_value=fresh), \
                mock.patch.object(gb, "write_with_claude_cli", side_effect=fake_claude):
            rc = gb.revise(self.state, "feedback", dry_run=True)
        self.assertEqual(rc, 0)
        self.assertIn("New Name", captured["prompt"])
        self.assertNotIn("Old Name", captured["prompt"])
        saved = json.loads((self.state / "catalog.json").read_text())
        self.assertEqual(saved["items"][0]["name"], "New Name")

    def test_unavailable_live_list_exits_1_and_writes_nothing(self):
        before = (self.state / "catalog.json").read_text()
        with mock.patch.object(gb, "fetch_catalog", side_effect=gb.CatalogUnavailable("HTTP 502")), \
                mock.patch.object(gb, "write_with_claude_cli") as claude:
            rc = gb.revise(self.state, "feedback", dry_run=False)
        self.assertEqual(rc, 1)
        claude.assert_not_called()
        self.assertEqual((self.state / "catalog.json").read_text(), before)


if __name__ == "__main__":
    unittest.main()
