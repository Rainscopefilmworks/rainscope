/* Shared bits for the redesigned rentals pages (staging).
   Data comes from this site's own /api/rentals/* functions, which read Square or the
   Rainscope app on RS-server (?source=app). Quote and dates live in localStorage. */
(function () {
  "use strict";

  var QUOTE_KEY = "rs_quote_v2";
  var DATES_KEY = "rs_dates_v2";
  var SOURCE_KEY = "rs_source_v2";

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function money(cents) {
    if (cents == null) return "";
    var d = cents / 100;
    return "$" + (cents % 100 ? d.toFixed(2) : String(d));
  }

  function read(key, fallback) {
    try {
      var v = JSON.parse(localStorage.getItem(key));
      return v == null ? fallback : v;
    } catch (e) {
      return fallback;
    }
  }
  function write(key, v) {
    try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) { /* private mode */ }
  }

  // Data source: ?source=app|square in the URL wins and is remembered.
  function source() {
    var q = new URLSearchParams(location.search).get("source");
    if (q === "app" || q === "square") write(SOURCE_KEY, q);
    return read(SOURCE_KEY, "square") === "app" ? "app" : "square";
  }

  function dates() {
    var d = read(DATES_KEY, null);
    if (!d || !d.from || !d.to || d.to <= d.from) return null;
    var today = new Date().toISOString().slice(0, 10);
    if (d.from < today) return null;
    return { from: d.from, to: d.to };
  }
  function setDates(d) {
    write(DATES_KEY, d);
    emit();
  }

  var quote = read(QUOTE_KEY, {});
  function inQuote(slug) { return Boolean(quote[slug]); }
  function toggle(card) {
    if (quote[card.slug]) delete quote[card.slug];
    else quote[card.slug] = {
      slug: card.slug, name: card.name, dayCents: card.dayCents, imageUrl: card.imageUrl,
      url: itemUrl(card), qty: 1,
    };
    write(QUOTE_KEY, quote);
    emit();
  }
  function setQty(slug, n) {
    if (!quote[slug]) return;
    n = Math.max(1, Math.min(20, n | 0));
    quote[slug].qty = n;
    write(QUOTE_KEY, quote);
    emit();
  }
  function clearQuote() { quote = {}; write(QUOTE_KEY, quote); emit(); }
  function remove(slug) { delete quote[slug]; write(QUOTE_KEY, quote); emit(); }
  function lines() { return Object.keys(quote).map(function (k) { return quote[k]; }); }

  var listeners = [];
  function on(fn) { listeners.push(fn); }
  function emit() { listeners.forEach(function (fn) { fn(); }); }

  function itemUrl(card) {
    return "/rentals/" + card.departmentSlug + "/" + card.slug + "/";
  }

  function query(extra) {
    var p = new URLSearchParams();
    p.set("source", source());
    var d = dates();
    if (d) { p.set("from", d.from); p.set("to", d.to); }
    Object.keys(extra || {}).forEach(function (k) { p.set(k, extra[k]); });
    return "?" + p.toString();
  }

  function getJSON(url) {
    return fetch(url, { cache: "no-store" }).then(function (r) {
      return r.text().then(function (t) {
        var data = null;
        try { data = JSON.parse(t); } catch (e) { /* not JSON */ }
        if (!r.ok) {
          var err = new Error((data && (data.detail || data.error)) || ("HTTP " + r.status));
          err.status = r.status;
          throw err;
        }
        return data;
      });
    });
  }

  function fmtDate(iso) {
    var d = new Date(iso + "T12:00:00");
    return d.toLocaleDateString("en-CA", { weekday: "short", month: "short", day: "numeric" });
  }
  function shortDate(iso) {
    var d = new Date(iso + "T12:00:00");
    return d.toLocaleDateString("en-CA", { month: "short", day: "numeric" });
  }

  var ICON_CAMERA = '<svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.4" aria-hidden="true"><rect x="3" y="7" width="13" height="11" rx="1.5"></rect><path d="m16 11 5-3v9l-5-3"></path><circle cx="9.5" cy="12.5" r="2.5"></circle></svg>';
  var ICON_PLUS = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M12 5v14M5 12h14"></path></svg>';
  var ICON_CHECK = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" aria-hidden="true"><path d="m5 12 5 5 9-10"></path></svg>';

  function photo(card) {
    if (card.imageUrl) {
      return '<img src="' + esc(card.imageUrl) + '" alt="' + esc(card.name) + '" loading="lazy" decoding="async">';
    }
    return '<span class="rs-ph">' + ICON_CAMERA + "<span>Photo coming soon</span></span>";
  }

  // Availability for the chosen dates, as a dot on the price row (card option D).
  function avail(card) {
    if (card.freeForDates == null) return "";
    var cls = "ok", txt = "Free";
    if (card.freeForDates <= 0) { cls = "out"; txt = "Booked"; }
    else if (card.freeForDates === 1 && card.units > 1) { cls = "few"; txt = "Last one"; }
    else if (card.freeForDates < card.units) { cls = "few"; txt = card.freeForDates + " left"; }
    return '<span class="rs-avail rs-avail--' + cls + '"><span class="rs-dot"></span>' + txt + "</span>";
  }

  // Product grid card, option D from the mockups ("Small icon button"):
  // name with a 26px add button beside it, then price with an availability dot.
  function cardHTML(card, opts) {
    opts = opts || {};
    var url = itemUrl(card);
    var added = inQuote(card.slug);
    var out = card.freeForDates != null && card.freeForDates <= 0;
    var label = out ? card.name + " is booked for your dates" : (added ? "Remove " : "Add ") + card.name + (added ? " from quote" : " to quote");
    var price = card.priceOnRequest
      ? '<span class="rs-price">Ask us</span>'
      : '<span class="rs-price">' + money(card.dayCents) + "<small> / day</small></span>";
    return (
      '<article class="rs-card rs-in">' +
      '<a class="rs-card__media" href="' + url + '" tabindex="-1" aria-hidden="true">' + photo(card) + "</a>" +
      '<div class="rs-card__body">' +
      (opts.tag ? '<span class="rs-tag">' + esc(opts.tag) + "</span>" : "") +
      '<div class="rs-card__row">' +
      '<h2 class="rs-card__name"><a href="' + url + '">' + esc(card.name) + "</a></h2>" +
      '<button type="button" class="rs-add" data-add="' + esc(card.slug) + '" aria-label="' + esc(label) + '" aria-pressed="' + (added ? "true" : "false") + '"' + (out || card.priceOnRequest ? " disabled" : "") + ">" +
      (added ? ICON_CHECK : ICON_PLUS) +
      "</button></div>" +
      '<div class="rs-card__row rs-card__row--base">' + price + avail(card) + "</div>" +
      "</div></article>"
    );
  }

  // ---------- Quote bar + drawer (shared by both pages) ----------
  var lastDays = null; // billed days from the server for the current dates

  function setBilledDays(n) { lastDays = n; renderBar(); }

  function subtotalCents() {
    var days = lastDays || 1;
    return lines().reduce(function (s, l) { return s + (l.dayCents || 0) * (l.qty || 1) * days; }, 0);
  }

  function datesLabel() {
    var d = dates();
    if (!d) return "Pick dates to see your total";
    return fmtDate(d.from) + " → " + fmtDate(d.to) + (lastDays ? " · " + lastDays + " billed day" + (lastDays === 1 ? "" : "s") : "");
  }

  function renderBar() {
    var bar = document.getElementById("rs-bar");
    var count = lines().length;
    document.querySelectorAll("[data-quote-count]").forEach(function (el) { el.textContent = String(count); });
    if (!bar) return;
    bar.hidden = count === 0;
    bar.querySelector("[data-bar-count]").textContent = count + " item" + (count === 1 ? "" : "s") + " in your quote";
    bar.querySelector("[data-bar-dates]").textContent = datesLabel();
    bar.querySelector("[data-bar-total]").innerHTML = money(subtotalCents()) + " <small>" + (dates() ? "before tax" : "per day, before tax") + "</small>";
    renderDrawer();
  }

  function renderDrawer() {
    var list = document.getElementById("rs-drawer-list");
    if (!list) return;
    var ls = lines();
    list.innerHTML = ls.length
      ? ls.map(function (l) {
          return (
            '<div class="rs-line">' +
            (l.imageUrl ? '<img src="' + esc(l.imageUrl) + '" alt="">' : '<span class="rs-line__ph"></span>') +
            '<div class="rs-line__txt"><div><a href="' + esc(l.url) + '" style="color:#fff">' + esc(l.name) + "</a></div><div>" + money(l.dayCents) + " / day</div></div>" +
            '<button type="button" class="rs-x" data-remove="' + esc(l.slug) + '" aria-label="Remove ' + esc(l.name) + '">' +
            '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"></path></svg></button></div>'
          );
        }).join("")
      : '<p class="rs-muted" style="padding:16px 0">Your quote is empty.</p>';
    document.getElementById("rs-drawer-dates").textContent = datesLabel();
    document.getElementById("rs-drawer-total").textContent = money(subtotalCents());
  }

  function openDrawer(open) {
    var d = document.getElementById("rs-drawer");
    if (!d) return;
    d.classList.toggle("is-open", open);
    if (open) {
      renderDrawer();
      var x = d.querySelector("[data-close]");
      if (x) x.focus();
    }
  }

  document.addEventListener("click", function (e) {
    var t = e.target.closest("[data-open-quote]");
    if (t) { e.preventDefault(); openDrawer(true); return; }
    if (e.target.closest("[data-close]") || e.target.classList.contains("rs-drawer__bg")) { openDrawer(false); return; }
    var r = e.target.closest("[data-remove]");
    if (r) { remove(r.getAttribute("data-remove")); }
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") openDrawer(false);
  });
  on(renderBar);

  // ---------- Staging data-source bar ----------
  function devbar(status) {
    var el = document.getElementById("rs-devbar");
    if (!el) return;
    var src = source();
    var other = src === "app" ? "square" : "app";
    var dot = status.ok === true ? "rs-dot rs-dot--ok" : status.ok === false ? "rs-dot rs-dot--bad" : "rs-dot";
    el.innerHTML =
      '<div class="rs-devbar__in"><strong>Staging</strong>' +
      "<span>Gear from: " + (src === "app" ? "the Rainscope app on RS-server" : "Square (all current items)") + "</span>" +
      '<span><span class="' + dot + '"></span>App API: ' + esc(status.text || "not called yet") + "</span>" +
      '<a href="?source=' + other + '">Switch to ' + (other === "app" ? "app data" : "Square data") + "</a>" +
      '<a href="/api-check/">API check</a></div>';
  }

  window.RS = {
    esc: esc, money: money, source: source, dates: dates, setDates: setDates,
    inQuote: inQuote, toggle: toggle, lines: lines, on: on, itemUrl: itemUrl,
    setQty: setQty, clearQuote: clearQuote,
    query: query, getJSON: getJSON, cardHTML: cardHTML, fmtDate: fmtDate, shortDate: shortDate,
    setBilledDays: setBilledDays, renderBar: renderBar, devbar: devbar, photo: photo,
  };
})();
