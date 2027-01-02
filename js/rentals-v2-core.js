/* Shared bits for the rentals pages.
   Data comes from this site's own /api/rentals/* functions, which read the Rainscope app.
   Quote and dates live in localStorage. */
(function () {
  "use strict";

  var QUOTE_KEY = "rs_quote_v2";
  var DATES_KEY = "rs_dates_v2";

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
  // A short message at the bottom of the page (for example "booked for your dates").
  var noticeTimer;
  function notify(msg) {
    var el = document.getElementById("rs-notice");
    if (!el) { el = document.createElement("div"); el.id = "rs-notice"; el.setAttribute("role", "status"); document.body.appendChild(el); }
    el.textContent = msg; el.classList.add("is-on");
    clearTimeout(noticeTimer); noticeTimer = setTimeout(function () { el.classList.remove("is-on"); }, 3500);
  }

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

  // List cards and other small pictures use the app's 800-wide copy (about a tenth of the size);
  // only the main photo on a gear page uses the full file. Only our own photo route gets ?w=800.
  function thumb(url) {
    if (typeof url !== "string" || url.indexOf("/api/app/website/photo/") !== 0 || url.indexOf("?") !== -1) return url;
    return url + "?w=800";
  }

  function photo(card, full) {
    if (card.imageUrl) {
      return '<img src="' + esc(full ? card.imageUrl : thumb(card.imageUrl)) + '" alt="' + esc(card.name) + '" loading="lazy" decoding="async">';
    }
    return '<span class="rs-ph">' + ICON_CAMERA + "<span>Photo coming soon</span></span>";
  }

  // Availability for the chosen dates, as a dot on the price row (card option D).
  function avail(card) {
    if (card.freeForDates == null) return "";
    var cls = "ok", txt = "Available";
    if (card.freeForDates <= 0) { cls = "out"; txt = "Booked"; }
    else if (card.freeForDates === 1 && card.units > 1) { cls = "few"; txt = "Last one"; }
    else if (card.freeForDates < card.units) { cls = "few"; txt = card.freeForDates + " left"; }
    return '<span class="rs-avail rs-avail--' + cls + '"><span class="rs-dot"></span>' + txt + "</span>";
  }

  // The + / check icon; phones also show a word beside it (CSS hides it on wider screens).
  function addInner(added) {
    return (added ? ICON_CHECK : ICON_PLUS) + '<span class="rs-add__t">' + (added ? "Added" : "Add") + "</span>";
  }

  // Product grid card, option D from the mockups ("Small icon button"):
  // name with a 26px add button beside it, then price with an availability dot.
  var shownCards = {}; // fade a card in only the first time it appears
  function groupPick(card, slug) {
    return (card.options.filter(function (o) { return o.item.slug === slug; })[0] || card.options[0]).item;
  }
  // A group is several gear types shown as one listing with a picker (for example V-mount batteries by capacity).
  function groupCardHTML(card, opts) {
    var first = !shownCards[card.slug];
    shownCards[card.slug] = true;
    var o = card.options[0].item;
    var url = itemUrl(o);
    var added = inQuote(o.slug);
    var out = o.freeForDates != null && o.freeForDates <= 0;
    var sel = '<select class="rs-opt" data-opts="' + esc(card.slug) + '" aria-label="Choose ' + esc(card.optionLabel || "option") + '">' +
      card.options.map(function (x) { return '<option value="' + esc(x.item.slug) + '">' + esc(x.label) + " · " + money(x.item.dayCents) + "</option>"; }).join("") + "</select>";
    // The other options' own links (hidden; the picker shows them). Same markup as groupCardHTML in lib/rentals-pages.js.
    var optlinks = '<span class="rs-optlinks" hidden>' + card.options.slice(1).map(function (x) {
      return '<a href="' + esc(itemUrl(x.item)) + '">' + esc(x.item.name) + "</a>";
    }).join("") + "</span>";
    return (
      '<article class="rs-card rs-card--group' + (first ? " rs-in" : "") + '"' + (opts && opts.hidden ? " hidden" : "") + ' data-group="' + esc(card.slug) + '">' +
      '<a class="rs-card__media" href="' + url + '" tabindex="-1" aria-hidden="true">' + photo(card.imageUrl ? { imageUrl: card.imageUrl, name: card.name } : o) + "</a>" +
      '<div class="rs-card__body">' +
      '<div class="rs-card__row">' +
      '<h2 class="rs-card__name"><a href="' + url + '">' + esc(card.name) + "</a></h2>" +
      '<button type="button" class="rs-add" data-add="' + esc(o.slug) + '" aria-label="' + esc((added ? "Remove " : "Add ") + o.name + (added ? " from quote" : " to quote")) + '" aria-pressed="' + (added ? "true" : "false") + '"' + (out ? ' data-booked="1" aria-disabled="true"' : "") + ">" +
      addInner(added) + "</button></div>" + sel + optlinks +
      '<div class="rs-card__row rs-card__row--base"><span class="rs-price" data-gprice>' + money(o.dayCents) + "<small> / day</small></span>" + avail(o) + "</div>" +
      "</div></article>"
    );
  }
  // The picker changed: point the card's links, price and add button at the chosen option.
  function groupChange(selectEl, card) {
    var o = groupPick(card, selectEl.value);
    var art = selectEl.closest("article");
    var url = itemUrl(o);
    // Only the picture and the name link follow the choice; the other options' links keep their own addresses.
    art.querySelectorAll(".rs-card__media, .rs-card__name a").forEach(function (a) { a.setAttribute("href", url); });
    var added = inQuote(o.slug);
    var out = o.freeForDates != null && o.freeForDates <= 0;
    var b = art.querySelector("button[data-add]");
    b.setAttribute("data-add", o.slug);
    b.setAttribute("aria-pressed", added ? "true" : "false");
    b.setAttribute("aria-label", (added ? "Remove " : "Add ") + o.name + (added ? " from quote" : " to quote"));
    if (out) { b.setAttribute("data-booked", "1"); b.setAttribute("aria-disabled", "true"); } else { b.removeAttribute("data-booked"); b.removeAttribute("aria-disabled"); }
    b.innerHTML = addInner(added);
    art.querySelector("[data-gprice]").innerHTML = money(o.dayCents) + "<small> / day</small>";
    var m = art.querySelector(".rs-card__media");
    // A group's own photo stays when the picker changes; without one the chosen option's photo shows.
    if (m && !card.imageUrl) m.innerHTML = photo(o);
  }

  function cardHTML(card, opts) {
    opts = opts || {};
    if (card.isGroup) return groupCardHTML(card, opts);
    var first = !shownCards[card.slug];
    shownCards[card.slug] = true;
    var url = itemUrl(card);
    var added = inQuote(card.slug);
    var out = card.freeForDates != null && card.freeForDates <= 0;
    var label = out ? card.name + " is booked for your dates" : (added ? "Remove " : "Add ") + card.name + (added ? " from quote" : " to quote");
    var price = card.priceOnRequest
      ? '<span class="rs-price">Ask us</span>'
      : '<span class="rs-price">' + money(card.dayCents) + "<small> / day</small></span>";
    return (
      '<article class="rs-card' + (first ? " rs-in" : "") + '"' + (opts.hidden ? " hidden" : "") + ">" +
      '<a class="rs-card__media" href="' + url + '" tabindex="-1" aria-hidden="true">' + photo(card) + "</a>" +
      '<div class="rs-card__body">' +
      ((opts.tag || card.isPackage) ? '<span class="rs-tag">' + esc(opts.tag || "Package") + "</span>" : "") +
      '<div class="rs-card__row">' +
      '<h2 class="rs-card__name"><a href="' + url + '">' + esc(card.name) + "</a></h2>" +
      '<button type="button" class="rs-add" data-add="' + esc(card.slug) + '" aria-label="' + esc(label) + '" aria-pressed="' + (added ? "true" : "false") + '"' + (card.priceOnRequest ? " disabled" : "") + (out ? ' data-booked="1" aria-disabled="true"' : "") + ">" +
      addInner(added) +
      "</button></div>" +
      '<div class="rs-card__row rs-card__row--base">' + price + avail(card) + "</div>" +
      "</div></article>"
    );
  }

  // Update add buttons in place after a quote change, so cards don't re-render
  // (a re-render replays the fade-in and makes the grid stutter).
  function syncAddButtons(root) {
    (root || document).querySelectorAll("button[data-add]").forEach(function (b) {
      var slug = b.getAttribute("data-add");
      var added = inQuote(slug);
      if ((b.getAttribute("aria-pressed") === "true") === added) return;
      b.setAttribute("aria-pressed", added ? "true" : "false");
      b.innerHTML = addInner(added);
      var name = b.getAttribute("aria-label").replace(/^(Add|Remove) /, "").replace(/ (to|from) quote$/, "");
      b.setAttribute("aria-label", (added ? "Remove " : "Add ") + name + (added ? " from quote" : " to quote"));
    });
  }

  // ---------- Date range calendar (mockup buy box, option A) ----------
  // RS.calendar(el, { state, onPick }) draws a month grid with the picked range, plus the
  // Pickup / Return summary under it. The first tap sets pickup, the second sets return.
  // `state` is an object the caller keeps, so the month and a half-picked range survive re-renders.
  function ymd(dt) { return dt.getFullYear() + "-" + String(dt.getMonth() + 1).padStart(2, "0") + "-" + String(dt.getDate()).padStart(2, "0"); }
  function todayYmd() { return ymd(new Date()); }
  // Closed days from the app (stat holidays, closure days). Weekends are closed as a rule.
  var closedDays = {};
  var closedLoad = null;
  // The earliest pickup the app will book online (same-day and next-day pickups are refused; orders after 3 pm count
  // as the next day). The app counts open days, so the date comes from its calendar feed and is never worked out here.
  // Missing (the live app doesn't send it yet): nothing is held back.
  var earliestPickup = "";
  function earliest() { return earliestPickup; }
  var closedAt = 0;
  // maxAge (ms): fetch the feed again when the last answer is older than this. The date moves forward at 3 pm,
  // so it is read again when a calendar opens and when the visitor comes back to the tab.
  function loadClosed(maxAge) {
    if (!closedLoad || (maxAge != null && Date.now() - closedAt > maxAge)) {
      closedAt = Date.now();
      closedLoad = fetch("/api/rentals/calendar", { headers: { Accept: "application/json" }, cache: "no-store" })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (d) {
          if (!d) return; // the feed is down: keep what we had
          var was = earliestPickup;
          earliestPickup = typeof d.earliestPickup === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d.earliestPickup) ? d.earliestPickup : "";
          closedDays = {};
          (d.closed || []).forEach(function (c) { closedDays[c.date] = c.reason; });
          if (earliestPickup !== was) document.dispatchEvent(new CustomEvent("rs:earliest"));
        })
        .catch(function () {});
    }
    return closedLoad;
  }
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible" && closedLoad) loadClosed(60000);
  });
  function closedReason(v) {
    var dow = new Date(v + "T12:00:00").getDay();
    if (dow === 0 || dow === 6) return "Closed weekends";
    if (closedDays[v] === "holiday") return "Closed for a holiday";
    if (closedDays[v]) return "Closed";
    return "";
  }
  function calendar(el, opts) {
    var st = opts.state || {};
    loadClosed(60000).then(function () { if (el.isConnected) draw(); });
    // The earliest pickup moved (it does at 3 pm): redraw, and drop a half-picked range that is now too soon.
    if (el._rsEarlyOff) el._rsEarlyOff();
    function onEarly() {
      if (!el.isConnected) return;
      if (st.start && earliestPickup && st.start < earliestPickup) st.start = null;
      draw();
    }
    document.addEventListener("rs:earliest", onEarly);
    el._rsEarlyOff = function () { document.removeEventListener("rs:earliest", onEarly); };
    function draw() {
      var d = dates();
      var from = st.start || (d && d.from);
      var to = st.start ? null : d && d.to;
      var today = todayYmd();
      if (!st.ym) st.ym = (from || today).slice(0, 7);
      var y = +st.ym.slice(0, 4), m = +st.ym.slice(5, 7) - 1;
      var first = new Date(y, m, 1), days = new Date(y, m + 1, 0).getDate();
      var title = first.toLocaleDateString("en-CA", { month: "long", year: "numeric" });
      var cells = "";
      for (var i = 0; i < first.getDay(); i++) cells += "<span></span>";
      for (var n = 1; n <= days; n++) {
        var v = ymd(new Date(y, m, n));
        var cls = "rs-cal__d";
        var shut = v >= today ? closedReason(v) : "";
        if (v < today) cls += " is-past";
        if (shut) cls += " is-closed";
        if (v === from) cls += " is-start" + (to ? " has-end" : "");
        if (v === to) cls += " is-end";
        if (from && to && v > from && v < to) cls += " is-in";
        if (v === today) cls += " is-today";
        var soon = earliestPickup && v >= today && v < earliestPickup;
        if (soon) cls += " is-soon";
        var off = v < today || soon || (shut && v !== from && v !== to);
        cells += '<button type="button" class="' + cls + '" data-day="' + v + '"' + (off ? " disabled" : "") +
          (shut ? ' title="' + shut + '"' : soon ? ' title="Call or email for same-day and next-day pickups"' : "") +
          ' aria-label="' + esc(fmtDate(v) + (shut ? ", " + shut.toLowerCase() : soon ? ", call or email to book" : "")) + '"' + (v === from || v === to ? ' aria-pressed="true"' : "") + ">" + n + "</button>";
      }
      var atNow = st.ym <= today.slice(0, 7);
      el.innerHTML =
        '<div class="rs-cal">' +
        '<div class="rs-cal__head"><button type="button" class="rs-cal__nav" data-month="-1" aria-label="Previous month"' + (atNow ? " disabled" : "") + ">‹</button>" +
        "<strong>" + esc(title) + '</strong><button type="button" class="rs-cal__nav" data-month="1" aria-label="Next month">›</button></div>' +
        '<div class="rs-cal__grid"><span class="rs-cal__wd">Su</span><span class="rs-cal__wd">Mo</span><span class="rs-cal__wd">Tu</span><span class="rs-cal__wd">We</span><span class="rs-cal__wd">Th</span><span class="rs-cal__wd">Fr</span><span class="rs-cal__wd">Sa</span>' +
        cells + "</div>" +
        (earliestPickup && earliestPickup > today ? '<p class="rs-cal__short" data-testid="cal-short-notice">Same-day and next-day pickups can\u2019t be booked online. <a href="tel:6045668855">Call (604) 566-8855</a> or <a href="mailto:rentals@rainscope.ca">email us</a> and we\u2019ll do our best to fit you in.</p>' : "") +
        "</div>" +
        '<div class="rs-pickret">' +
        '<div class="rs-pickret__c' + (st.start ? "" : (d ? "" : " is-next")) + '"><div class="rs-pickret__k">Pickup · after 1 pm</div><div class="rs-pickret__v">' + (from ? esc(fmtDate(from)) : "Pick a day") + "</div></div>" +
        '<div class="rs-pickret__c' + (st.start ? " is-next" : "") + '"><div class="rs-pickret__k">Return · before 11 am</div><div class="rs-pickret__v">' + (to ? esc(fmtDate(to)) : st.start ? "Pick a day" : "–") + "</div></div>" +
        "</div>";
    }
    if (el._rsCalOff) el._rsCalOff();
    function onClick(e) {
      var nav = e.target.closest("[data-month]");
      if (nav && !nav.disabled) {
        var y = +st.ym.slice(0, 4), m = +st.ym.slice(5, 7) - 1 + (+nav.getAttribute("data-month"));
        st.ym = ymd(new Date(y, m, 1)).slice(0, 7);
        draw();
        return;
      }
      var b = e.target.closest("[data-day]");
      if (!b || b.disabled) return;
      var v = b.getAttribute("data-day");
      if (!st.start || v <= st.start) { st.start = v; draw(); return; }
      var r = { from: st.start, to: v };
      st.start = null;
      opts.onPick(r);
      if (el.isConnected) draw();
    }
    el.addEventListener("click", onClick);
    el._rsCalOff = function () { el.removeEventListener("click", onClick); };
    draw();
    return { redraw: draw, reset: function () { st.start = null; draw(); } };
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

  // The quote's count and total in words. The bar and the item page's quote row both show these.
  function quoteTotals() {
    var count = lines().length;
    return {
      count: count + " item" + (count === 1 ? "" : "s") + " in your quote",
      total: money(subtotalCents()) + " <small>" + (dates() ? "before tax" : "per day, before tax") + "</small>",
    };
  }

  function renderBar() {
    var bar = document.getElementById("rs-bar");
    var count = lines().length;
    document.querySelectorAll("[data-quote-count]").forEach(function (el) { el.textContent = String(count); });
    if (!bar) return;
    bar.hidden = count === 0;
    // The sidebar gets shorter while the bar shows, so its last lines are never under it.
    document.body.classList.toggle("rs-has-bar", count > 0 && getComputedStyle(bar).display !== "none");
    var t = quoteTotals();
    bar.querySelector("[data-bar-count]").textContent = t.count;
    bar.querySelector("[data-bar-dates]").textContent = datesLabel();
    bar.querySelector("[data-bar-total]").innerHTML = t.total;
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
            (l.imageUrl ? '<img src="' + esc(thumb(l.imageUrl)) + '" alt="">' : '<span class="rs-line__ph"></span>') +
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

  // Like the home page: the site header is clear at the top and turns solid once the page scrolls under it.
  (function () {
    var hd = document.querySelector("header.site-header");
    if (!hd) return;
    function stuck() { hd.classList.toggle("is-scrolled", window.scrollY > 8); }
    window.addEventListener("scroll", stuck, { passive: true });
    stuck();
  })();

  window.RS = {
    notify: notify,
    esc: esc, money: money, dates: dates, setDates: setDates,
    inQuote: inQuote, toggle: toggle, syncAddButtons: syncAddButtons, calendar: calendar, earliest: earliest, loadClosed: loadClosed, lines: lines, on: on, itemUrl: itemUrl,
    setQty: setQty, clearQuote: clearQuote,
    query: query, getJSON: getJSON, cardHTML: cardHTML, groupChange: groupChange, fmtDate: fmtDate, shortDate: shortDate,
    setBilledDays: setBilledDays, renderBar: renderBar, quoteTotals: quoteTotals, photo: photo, thumb: thumb,
  };
})();
