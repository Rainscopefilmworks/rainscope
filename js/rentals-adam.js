// Rentals page on AdamRMS (website-plan.md step 5). Replaces rentals.js + Square: the gear comes from the W5 catalog,
// and every price and availability check is the server's quote (W5q). The browser does no day maths.
(function () {
  "use strict";

  // The rentals Worker: same origin on rainscope.ca (route /api/rentals/*), its workers.dev address on previews
  var API = (window.RENTALS_API_BASE || "") + "/api/rentals";
  var CART_KEY = "rs_cart_adam";
  var ORDER_KEY = "rs_order_key_adam";
  var DATES_KEY = "rs_dates_adam";
  var DAY = 86400000;

  // An item page (/rentals/<web address>/, made by the Worker) sets <body data-item>: one item, same dates and cart
  var ITEM = document.body.getAttribute("data-item") || null;
  var catalog = { items: [], categories: [] };
  var bySlug = {};
  var activeCat = "all";
  var cart = load(CART_KEY, []);
  var quote = null;
  var avail = null; // { ok, items: { slug: { free, units } } } for the chosen dates, or null before dates
  var availLoading = false;
  var availSeq = 0;
  var quoteSeq = 0;
  var quoteTimer = null;
  var submitting = false;
  var turnstileId = null;
  var turnstileToken = "";

  function $(id) { return document.getElementById(id); }
  function load(key, fallback) {
    try { var v = JSON.parse(localStorage.getItem(key) || "null"); return v || fallback; } catch (e) { return fallback; }
  }
  function save(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) { /* private mode */ } }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function ymd(d) {
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function isWeekend(v) {
    if (!v) return false;
    var day = new Date(v + "T12:00:00").getDay();
    return day === 0 || day === 6;
  }
  function nextWeekday(d) {
    var r = new Date(d);
    while (r.getDay() === 0 || r.getDay() === 6) r.setDate(r.getDate() + 1);
    return r;
  }
  function niceDate(v) {
    // "2026-11-02 13:00:00" → "Mon 2 Nov, 1 pm"
    var d = new Date(v.replace(" ", "T"));
    var h = d.getHours();
    return d.toLocaleDateString("en-CA", { weekday: "short", day: "numeric", month: "short" }) +
      ", " + (h % 12 || 12) + (h < 12 ? " am" : " pm");
  }

  function dayOnly(v) {
    // "2026-11-02 13:00:00" → "Mon 2 Nov"
    return new Date(v.replace(" ", "T")).toLocaleDateString("en-CA", { weekday: "short", day: "numeric", month: "short" });
  }

  // --- toast (same as the live page) ----------------------------------------------------------------------------
  function showToast(msg) {
    var t = $("rs-toast");
    if (!t) return;
    t.textContent = msg;
    t.hidden = false;
    requestAnimationFrame(function () { t.classList.add("show"); });
    setTimeout(function () {
      t.classList.remove("show");
      setTimeout(function () { t.hidden = true; }, 200);
    }, 1200);
  }

  // --- catalog ----------------------------------------------------------------------------------------------------
  function skeleton(n) {
    var card = '<div class="catalog-skeleton-card gear-card" aria-hidden="true"><div class="catalog-skeleton-media"></div>' +
      '<div class="catalog-skeleton-body"><div class="catalog-skeleton-line short"></div><div class="catalog-skeleton-line long"></div>' +
      '<div class="catalog-skeleton-line medium"></div></div></div>';
    return new Array(n + 1).join(card);
  }

  async function loadCatalog() {
    var grid = $("gear-catalog");
    if (grid) grid.innerHTML = skeleton(8);
    try {
      var res = await fetch(API + "/catalog");
      if (!res.ok) throw new Error("HTTP " + res.status);
      catalog = await res.json();
      bySlug = {};
      catalog.items.forEach(function (it) { bySlug[it.slug] = it; });
      // Drop anything no longer on the website
      cart = cart.filter(function (l) { return bySlug[l.slug]; });
      save(CART_KEY, cart);
      if (!ITEM) renderCategories();
      renderGrid();
    } catch (e) {
      if (ITEM) { $("rs-item-pill").innerHTML = "<span class='rs-pill rs-pill-none'>Couldn’t load. Please refresh.</span>"; return; }
      grid.innerHTML = "<div style='color:#f87171; padding:1.5rem;'><strong>Couldn’t load the gear list.</strong> Please refresh, or email rentals@rainscope.ca.</div>";
      $("rs-cats-list").innerHTML = "";
    } finally {
      if (grid) grid.setAttribute("aria-busy", "false");
    }
  }

  // Groups (Camera, Lighting…) with their categories under them; the catalog sends categories in group order.
  // activeCat is "all", "group:<name>" or a category slug. Opening a group shows all its gear and its categories.
  function groupsOf(categories) {
    var groups = [];
    categories.forEach(function (c) {
      var name = c.group || "Other";
      var g = groups[groups.length - 1];
      if (!g || g.name !== name) groups.push(g = { name: name, count: 0, categories: [] });
      g.count += c.count;
      g.categories.push(c);
    });
    return groups;
  }

  function renderCategories() {
    var list = $("rs-cats-list");
    var groups = groupsOf(catalog.categories);
    var open = null;
    groups.forEach(function (g) {
      if (activeCat === "group:" + g.name || g.categories.some(function (c) { return c.slug === activeCat; })) open = g.name;
    });
    function btn(key, label, count, cls, extra) {
      return '<button type="button" class="filter-btn ' + cls + (key === activeCat ? " active" : "") + '" data-cat="' + esc(key) + '"' + (extra || "") + ">" +
        "<span>" + esc(label) + '</span> <span class="filter-count">(' + count + ")</span></button>";
    }
    list.innerHTML = "<li>" + btn("all", "All", catalog.items.length, "") + "</li>" + groups.map(function (g) {
      var isOpen = g.name === open;
      return '<li class="rs-group' + (isOpen ? " open" : "") + '">' +
        btn("group:" + g.name, g.name, g.count, "rs-group-btn", ' aria-expanded="' + isOpen + '"') +
        (isOpen && g.categories.length > 1 ? '<ul class="rs-subcats">' + g.categories.map(function (c) {
          return "<li>" + btn(c.slug, c.name, c.count, "rs-subcat-btn") + "</li>";
        }).join("") + "</ul>" : "") + "</li>";
    }).join("");
    list.querySelectorAll("[data-cat]").forEach(function (b) {
      b.addEventListener("click", function () {
        var key = b.getAttribute("data-cat");
        // A second click on the open group's own button closes it again
        activeCat = key === activeCat && key.indexOf("group:") === 0 ? "all" : key;
        renderCategories();
        renderGrid();
      });
    });
  }

  function inActive(it) {
    if (activeCat === "all") return true;
    if (activeCat.indexOf("group:") === 0) return (it.category.group || "Other") === activeCat.slice(6);
    return it.category.slug === activeCat;
  }

  function renderGrid() {
    if (ITEM) { renderItem(); return; }
    var grid = $("gear-catalog");
    var q = ($("rs-search").value || "").toLowerCase().trim();
    var list = catalog.items.filter(function (it) {
      if (!inActive(it)) return false;
      if (!q) return true;
      return (it.name + " " + (it.manufacturer || "") + " " + it.category.name).toLowerCase().indexOf(q) >= 0;
    });
    if (!list.length) {
      grid.innerHTML = "<em>No items match your search or filter.</em>";
      return;
    }
    grid.innerHTML = list.map(function (it) {
      var href = "/rentals/" + encodeURIComponent(it.slug) + "/";
      var img = it.photos[0]
        ? '<img class="gear-image" loading="lazy" src="' + esc(it.photos[0]) + '" alt="' + esc(it.name) + '">'
        : '<div class="gear-image-placeholder" aria-hidden="true"></div>';
      return '<article class="gear-card glass-panel' + (freeOf(it.slug) === 0 ? " rs-unavailable" : "") + '">' +
        '<a class="gear-media" href="' + href + '" tabindex="-1" aria-hidden="true">' + img + "</a>" +
        '<div class="gear-body">' +
        '<div class="gear-header"><div class="gear-category">' + esc(it.category.name) + "</div>" +
        '<div class="gear-price">' + esc(it.dayRate.display) + " / day</div></div>" +
        '<h3 class="gear-title"><a href="' + href + '">' + esc(it.name) + "</a></h3>" +
        '<div class="gear-options">' + pill(it) + "</div>" +
        '<button type="button" class="btn btn-secondary add-to-quote-btn" data-add="' + esc(it.slug) + '"' +
        (freeOf(it.slug) === 0 ? " disabled>Booked" : ">Add to Quote") + "</button>" +
        "</div></article>";
    }).join("");
    grid.querySelectorAll("[data-add]").forEach(function (btn) {
      btn.addEventListener("click", function () { addToCart(btn.getAttribute("data-add")); });
    });
  }

  // The item page's pill and button (its name, photos and description are already in the HTML)
  function renderItem() {
    var it = bySlug[ITEM];
    var btn = $("rs-item-add");
    if (!it) {
      $("rs-item-pill").innerHTML = '<span class="rs-pill rs-pill-none">No longer on the website</span>';
      btn.disabled = true;
      return;
    }
    $("rs-item-pill").innerHTML = pill(it);
    var booked = freeOf(it.slug) === 0;
    btn.disabled = booked;
    btn.textContent = booked ? "Booked for these dates" : "Add to Quote";
    $("rs-item").classList.toggle("rs-unavailable", booked);
  }

  // --- availability for the chosen dates: a pill on every card ----------------------------------------------------
  // free count for these dates, or null when there are no dates (or the answer isn't in yet)
  function freeOf(slug) {
    if (!avail || !avail.ok || availLoading || !avail.items[slug]) return null;
    return avail.items[slug].free;
  }

  function pill(it) {
    var free = freeOf(it.slug);
    var n = it.units;
    if (free === null) {
      var text = n + (n === 1 ? " unit" : " units");
      return '<span class="rs-pill rs-pill-idle' + (availLoading ? " rs-pill-loading" : "") + '">' +
        (availLoading ? "Checking…" : esc(text)) + "</span>";
    }
    if (free === 0) return '<span class="rs-pill rs-pill-none">Booked for these dates</span>';
    if (free >= n) return '<span class="rs-pill rs-pill-all">' + (n === 1 ? "Available" : "All " + n + " available") + "</span>";
    return '<span class="rs-pill rs-pill-some">' + free + " of " + n + " available</span>";
  }

  function datesReady() {
    var d = dates();
    return !!(d.pickup && d.return);
  }

  function setDateMsg(msg, isError) {
    var el = $("rs-datebar-msg");
    el.textContent = msg;
    el.classList.toggle("rs-err", !!isError);
  }

  async function fetchAvailability() {
    var seq = ++availSeq;
    if (!datesReady()) {
      avail = null;
      availLoading = false;
      setDateMsg("Pick your dates to see what’s available. Weekday pickups and returns only.");
      renderGrid();
      return;
    }
    availLoading = true;
    setDateMsg("Checking availability…");
    renderGrid();
    var d = dates();
    var data;
    try {
      var res = await fetch(API + "/availability", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pickup: d.pickup, return: d.return }),
      });
      data = await res.json();
    } catch (e) {
      data = { ok: false, errors: [{ message: "Couldn’t check availability. Please try again." }] };
    }
    if (seq !== availSeq) return; // the dates changed while this was out
    avail = data;
    availLoading = false;
    if (data.ok) {
      // Just the dates and days (Jackson, 2026-10-21: "7 of 8 items available" would read "270 of 280" with the full catalog)
      setDateMsg(niceDate(data.pickup) + " → " + niceDate(data.return) + " · " + data.days + (data.days === 1 ? " billable day" : " billable days"));
    } else {
      setDateMsg((data.errors || []).map(function (x) { return x.message; }).join(" "), true);
    }
    renderGrid();
  }

  function datesChanged() {
    var d = dates();
    try { sessionStorage.setItem(DATES_KEY, JSON.stringify(d)); } catch (e) { /* ignore */ }
    $("rs-datebar").classList.remove("rs-attention");
    // Keep the return after the pickup
    if (d.pickup) $("rental-end").min = d.pickup;
    fetchAvailability();
    requestQuote();
  }

  // --- cart -------------------------------------------------------------------------------------------------------
  function addToCart(slug) {
    var item = bySlug[slug];
    if (!item || freeOf(slug) === 0) return;
    var line = cart.find(function (l) { return l.slug === slug; });
    if (line) {
      var max = freeOf(slug) === null ? item.units : freeOf(slug);
      if (line.qty >= max) { showToast(max < item.units ? "That’s all that’s free for these dates" : "That’s all we have of this one"); return; }
      line.qty += 1;
    } else {
      cart.push({ slug: slug, qty: 1 });
    }
    save(CART_KEY, cart);
    $("rs-booked").hidden = true;
    renderCart();
    requestQuote();
    showToast("Added to quote");
  }

  function renderCart() {
    var list = $("cart-items-list");
    var units = cart.reduce(function (n, l) { return n + l.qty; }, 0);
    ["cart-badge", "cart-panel-count"].forEach(function (id) {
      var el = $(id);
      if (!el) return;
      el.textContent = String(units);
      el.hidden = units === 0;
    });
    var perDay = cart.reduce(function (s, l) { return s + (bySlug[l.slug] ? bySlug[l.slug].dayRate.cents * l.qty : 0); }, 0);
    $("cart-toggle-day-rate").textContent = perDay ? money(perDay) + "/day" : "";

    var show = cart.length > 0;
    $("rs-dates").style.display = show ? "" : "none";
    $("cart-summary").style.display = show ? "" : "none";
    $("quote-submission-form").style.display = show ? "flex" : "none";
    if (!show) {
      list.innerHTML = $("rs-booked").hidden ? "<em>Your quote list is empty.</em>" : "";
      quote = null;
      return;
    }

    $("rs-cart-when").textContent = quote && quote.ok ? niceDate(quote.pickup) + " → " + niceDate(quote.return)
      : datesReady() ? "" : "No dates yet.";
    $("rs-change-dates").textContent = datesReady() ? "Change dates" : "Pick dates";

    var lines = quote && quote.items ? quote.items : [];
    list.innerHTML = cart.map(function (l, i) {
      var it = bySlug[l.slug] || { name: l.slug, units: 1, dayRate: { display: "—" } };
      var q = lines.find(function (x) { return x.slug === l.slug; });
      var meta = it.dayRate.display + " / day";
      var bad = false;
      if (q && q.ok && q.amount) meta = q.amount.display + " for " + quote.days + (quote.days === 1 ? " day" : " days");
      if (q && !q.ok) { meta = q.message; bad = true; }
      return '<div class="commerce-cart-item"><div>' +
        '<div class="commerce-cart-item-title">' + esc(it.name) + "</div>" +
        '<div class="commerce-cart-item-meta' + (bad ? " rs-bad" : "") + '">' + esc(meta) + "</div></div>" +
        '<div class="commerce-cart-item-controls">' +
        '<input type="number" min="1" max="' + it.units + '" data-i="' + i + '" value="' + l.qty + '" aria-label="Quantity">' +
        '<button type="button" class="commerce-cart-item-remove" data-rm="' + i + '" aria-label="Remove">&times;</button>' +
        "</div></div>";
    }).join("");
    list.querySelectorAll("input[type=number]").forEach(function (inp) {
      inp.addEventListener("change", function () {
        var l = cart[Number(inp.getAttribute("data-i"))];
        if (!l) return;
        var max = bySlug[l.slug] ? bySlug[l.slug].units : 20;
        l.qty = Math.min(max, Math.max(1, parseInt(inp.value, 10) || 1));
        save(CART_KEY, cart);
        renderCart();
        requestQuote();
      });
    });
    list.querySelectorAll("[data-rm]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        cart.splice(Number(btn.getAttribute("data-rm")), 1);
        save(CART_KEY, cart);
        renderCart();
        requestQuote();
      });
    });
  }

  function money(cents) {
    return new Intl.NumberFormat("en-CA", { style: "currency", currency: catalog.currency || "CAD" }).format(cents / 100);
  }

  // --- quote (W5q): the server's availability and price ------------------------------------------------------------
  function dates() { return { pickup: $("rental-start").value, return: $("rental-end").value }; }

  function requestQuote() {
    clearTimeout(quoteTimer);
    quoteTimer = setTimeout(fetchQuote, 300);
  }

  async function fetchQuote() {
    if (!cart.length) { renderQuote(); return; }
    if (!datesReady()) {
      quoteSeq++;
      quote = null;
      renderQuote();
      setQuoteMsg("Pick your pickup and return dates above to see the price.");
      renderCart();
      return;
    }
    var d = dates();
    var seq = ++quoteSeq;
    setQuoteMsg("");
    $("rs-days").textContent = "…";
    try {
      var res = await fetch(API + "/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pickup: d.pickup, return: d.return, items: cart }),
      });
      var data = await res.json();
      if (seq !== quoteSeq) return; // an older answer arriving late
      quote = data;
    } catch (e) {
      if (seq !== quoteSeq) return;
      quote = { ok: false, errors: [{ field: "form", message: "Couldn’t check availability. Please try again." }] };
    }
    renderQuote();
    renderCart();
  }

  function setQuoteMsg(msg) {
    var el = $("rs-quote-msg");
    el.textContent = msg || "";
    el.hidden = !msg;
  }

  function renderQuote() {
    var ok = quote && quote.ok;
    $("rs-when").textContent = ok ? niceDate(quote.pickup) + " → " + niceDate(quote.return) : "";
    $("rs-days").textContent = ok ? String(quote.days) : "—";
    $("rs-subtotal").textContent = ok && quote.available ? quote.subtotal.display : "—";
    $("rs-taxes").innerHTML = ok && quote.available
      ? quote.taxes.map(function (t) { return "<div>" + esc(t.name) + " (" + t.rate + "%): " + esc(t.display) + "</div>"; }).join("")
      : "";
    $("rs-total").textContent = ok && quote.available ? quote.total.display : "—";
    if (!quote) setQuoteMsg("");
    else if (!quote.ok) setQuoteMsg((quote.errors || []).map(function (e) { return e.message; }).join(" "));
    else if (!quote.available) setQuoteMsg("Some of this gear isn’t available for these dates. Change the dates or remove it.");
    else setQuoteMsg("");
    updateSubmit();
  }

  function updateSubmit() {
    var btn = $("quote-submission-form").querySelector('[type="submit"]');
    btn.disabled = submitting || !(quote && quote.ok && quote.available) || !turnstileToken;
  }

  // --- order (W5o) --------------------------------------------------------------------------------------------------
  function customer() {
    var name = ($("rental-first").value.trim() + " " + $("rental-last").value.trim()).trim();
    return {
      name: name,
      email: $("rental-email").value.trim(),
      phone: $("rental-phone").value.trim(),
      company: $("rental-company").value.trim(),
      notes: $("rental-note").value.trim(),
    };
  }

  // One key per booking attempt. A retry of the same booking (network error, "still processing") reuses it, so W5o
  // answers it instead of booking twice; any change to the booking gets a new key, since W5o refuses a reused key
  // with a different order.
  function orderKey(fingerprint) {
    var saved = null;
    try { saved = JSON.parse(sessionStorage.getItem(ORDER_KEY) || "null"); } catch (e) { /* ignore */ }
    if (saved && saved.fp === fingerprint) return saved.key;
    var bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    var key = "web-" + Array.from(bytes, function (b) { return b.toString(16).padStart(2, "0"); }).join("");
    try { sessionStorage.setItem(ORDER_KEY, JSON.stringify({ key: key, fp: fingerprint })); } catch (e) { /* ignore */ }
    return key;
  }
  function forgetKey() { try { sessionStorage.removeItem(ORDER_KEY); } catch (e) { /* ignore */ } }

  function status(msg) { $("rs-status").textContent = msg || ""; }

  async function submitOrder(e) {
    e.preventDefault();
    e.stopImmediatePropagation();
    if (submitting) return;
    var c = customer();
    if (!$("rental-first").value.trim() || !c.email || !c.phone) { status("Please fill in your name, email and phone."); return; }
    var d = dates();
    var body = { pickup: d.pickup, return: d.return, items: cart, customer: c };
    body.key = orderKey(JSON.stringify(body));
    body.turnstile = turnstileToken;

    submitting = true;
    updateSubmit();
    status("Booking…");
    var data = null;
    try {
      var res = await fetch(API + "/order", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      data = await res.json();
    } catch (err) {
      status("We couldn’t reach the booking system. Please press Book again; you won’t be booked twice.");
    } finally {
      submitting = false;
      resetTurnstile();
    }
    if (!data) return;

    if (data.ok && data.booked) {
      forgetKey();
      showBooked(data);
      fetchAvailability();
      return;
    }
    if (data.ok && data.reason === "in_progress") {
      status(data.message + " Press Book again in a few seconds to see the result.");
      return;
    }
    forgetKey();
    if (data.ok && data.reason === "unavailable") {
      quote = data.quote;
      renderQuote();
      renderCart();
      fetchAvailability();
      status(data.message);
      return;
    }
    status((data.errors || []).map(function (x) { return x.message; }).join(" ") || "Booking failed. Please try again.");
  }

  function showBooked(r) {
    var box = $("rs-booked");
    box.innerHTML = "<h3>You’re booked" + (r.reference ? " · " + esc(r.reference) : "") + "</h3>" +
      "<div>" + r.items.map(function (i) { return esc(i.qty + " × " + i.name); }).join("<br>") + "</div>" +
      "<div style='margin-top:0.5rem;'>Pick up " + esc(dayOnly(r.pickup)) + " after 1 pm<br>Return " + esc(dayOnly(r.return)) + " before 11 am</div>" +
      "<div style='margin-top:0.5rem;'>Total <strong>" + esc(r.total.display) + "</strong> (" + r.days + (r.days === 1 ? " day" : " days") + ")</div>" +
      "<p class='rs-pay-note'>We’ve emailed your invoice to " + esc(r.email) + ", with the rental agreement to sign. " +
      "Pay at pickup, or online from the invoice.</p>";
    box.hidden = false;
    cart = [];
    save(CART_KEY, cart);
    quote = null;
    status("");
    $("quote-submission-form").reset();
    renderQuote();
    renderCart();
  }

  // --- Turnstile ------------------------------------------------------------------------------------------------------
  async function initTurnstile() {
    var cfg = await fetch(API + "/config").then(function (r) { return r.json(); }).catch(function () { return {}; });
    if (!cfg.turnstileSiteKey) return;
    (function wait() {
      if (!window.turnstile) { setTimeout(wait, 200); return; }
      turnstileId = window.turnstile.render("#rs-turnstile", {
        sitekey: cfg.turnstileSiteKey,
        action: "turnstile-spin-v1",   // Cloudflare's marker for Turnstile analytics; the Worker doesn't check it
        theme: "dark",
        callback: function (t) { turnstileToken = t; updateSubmit(); },
        "expired-callback": function () { turnstileToken = ""; updateSubmit(); },
        "error-callback": function () { turnstileToken = ""; updateSubmit(); },
      });
    })();
  }
  function resetTurnstile() {
    turnstileToken = "";
    if (window.turnstile && turnstileId !== null) window.turnstile.reset(turnstileId);
    updateSubmit();
  }

  // --- start ----------------------------------------------------------------------------------------------------------
  function init() {
    if (window.CommerceCartShell) window.CommerceCartShell.init({ dialogId: "cart-modal", toggleId: "cart-toggle" });

    var start = $("rental-start");
    var end = $("rental-end");
    start.min = end.min = ymd(new Date());
    try {
      var saved = JSON.parse(sessionStorage.getItem(DATES_KEY) || "null");
      if (saved) { start.value = saved.pickup || ""; end.value = saved.return || ""; }
    } catch (e) { /* ignore */ }
    [start, end].forEach(function (el) {
      el.addEventListener("change", function () {
        if (isWeekend(el.value)) {
          el.value = "";
          var m = $("weekend-modal");
          if (m && m.showModal) m.showModal();
        }
        // Picking a pickup first: suggest a return 3 days later (next weekday) so the pills show straight away
        if (el === start && start.value && !end.value) {
          end.value = ymd(nextWeekday(new Date(new Date(start.value + "T12:00:00").getTime() + 3 * DAY)));
        }
        datesChanged();
      });
    });
    $("rs-change-dates").addEventListener("click", function () {
      var bar = $("rs-datebar");
      bar.scrollIntoView({ behavior: "smooth", block: "center" });
      bar.classList.add("rs-attention");
      start.focus({ preventScroll: true });
    });

    if (ITEM) {
      $("rs-item-add").addEventListener("click", function () { addToCart(ITEM); });
      document.querySelectorAll("[data-photo]").forEach(function (b) {
        b.addEventListener("click", function () {
          $("rs-item-photo").src = b.getAttribute("data-photo");
          document.querySelectorAll("[data-photo]").forEach(function (x) { x.classList.toggle("active", x === b); });
        });
      });
    } else {
      // "More in this category" links from an item page: /rentals/?category=<slug>
      try { activeCat = new URLSearchParams(location.search).get("category") || "all"; } catch (e) { /* ignore */ }
      $("rs-search").addEventListener("input", renderGrid);
    }
    $("quote-submission-form").addEventListener("submit", submitOrder, true);

    renderCart();
    loadCatalog().then(function () { renderCart(); fetchAvailability(); requestQuote(); });
    initTurnstile();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
