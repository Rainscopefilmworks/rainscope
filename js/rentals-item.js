/* Rentals item page (staging redesign). The page function puts the item's data in
   #item-data; with dates picked we refetch for availability and billed days. */
(function () {
  "use strict";
  var RS = window.RS;
  var $root = document.getElementById("rs-item");
  var mqPhone = window.matchMedia("(max-width: 600px)");
  var item = null;
  try { item = JSON.parse(document.getElementById("item-data").textContent || "null"); } catch (e) { item = null; }

  var parts = location.pathname.split("/").filter(Boolean); // rentals, dept, slug
  var slug = parts[2];

  // Box option A: three rate tiles. Tapping one picks those dates; the tile that
  // matches the chosen dates is highlighted (Weekend when no dates are picked).
  function rate(kind, k, v, s, hi) {
    return '<button type="button" class="rs-rate' + (hi ? " rs-rate--hi" : "") + '" data-pick="' + kind + '" aria-pressed="' + (hi ? "true" : "false") + '">' +
      '<span class="rs-rate__k">' + k + '</span><span class="rs-rate__v">' + v + '</span><span class="rs-rate__s">' + s + "</span></button>";
  }

  function iso(dt) { return dt.getFullYear() + "-" + String(dt.getMonth() + 1).padStart(2, "0") + "-" + String(dt.getDate()).padStart(2, "0"); }
  function addDays(dt, n) { var x = new Date(dt); x.setDate(x.getDate() + n); return x; }
  function parse(s) { var p = s.split("-"); return new Date(+p[0], +p[1] - 1, +p[2]); }

  function pickRange(kind) {
    var t = new Date(); t.setHours(12, 0, 0, 0);
    var start = addDays(t, 1);
    var e = RS.earliest && RS.earliest(); // the app's earliest online pickup, when it sends one
    if (e && parse(e) > start) start = parse(e);
    if (kind === "weekend") {
      while (start.getDay() !== 5) start = addDays(start, 1);
      return { from: iso(start), to: iso(addDays(start, 3)) };
    }
    if (kind === "week") return { from: iso(start), to: iso(addDays(start, 7)) };
    return { from: iso(start), to: iso(addDays(start, 1)) };
  }

  function kindOf(d) {
    if (!d) return "weekend";
    var a = parse(d.from), b = parse(d.to);
    var span = Math.round((b - a) / 86400000);
    if (span >= 7) return "week";
    if (a.getDay() === 5 && b.getDay() === 1 && span === 3) return "weekend";
    return span <= 1 ? "day" : "";
  }

  document.body.classList.add("rs-itempage");

  var calOpen = null; // phones: is the calendar open? (null = not chosen yet: open when no dates)

  function isCalOpen() { return calOpen == null ? !RS.dates() : calOpen; }

  // Phones: a small "Your dates / Change" card; the calendar opens by itself when no dates are chosen yet.
  function datesCard(d, out) {
    var note = "";
    if (d && item.freeForDates != null) note = out ? '<div class="rs-datescard__note rs-datescard__note--bad">Booked on these dates.</div>' : "";
    return '<div class="rs-datescard' + (isCalOpen() ? " is-open" : "") + '"><div class="rs-datescard__row"><div><div class="rs-datescard__k">Your dates</div>' +
      '<div class="rs-datescard__v">' + (d ? RS.esc(RS.fmtDate(d.from) + " to " + RS.fmtDate(d.to)) : "Pick pickup and return days") + "</div></div>" +
      '<button type="button" class="rs-datescard__btn" id="rs-i-change" aria-expanded="' + (isCalOpen() ? "true" : "false") + '" aria-controls="rs-i-cal">' + (isCalOpen() ? "Close" : d ? "Change" : "Pick") + "</button></div>" + note + "</div>" +
      "";
  }

  // Other options of the same website group, as links to their own pages (each stays its own gear type).
  function groupPicker() {
    var g = item.group;
    if (!g || !g.options || g.options.length < 2) return "";
    return '<div class="rs-opts__label">' + RS.esc(g.optionLabel || "Option") + '</div><div class="rs-opts" role="group" aria-label="Choose ' + RS.esc((g.optionLabel || "option").toLowerCase()) + '">' +
      g.options.map(function (o) {
        var cur = o.slug === item.slug;
        return '<a class="rs-opt" href="/rentals/' + encodeURIComponent(item.departmentSlug) + "/" + encodeURIComponent(o.slug) + '/"' + (cur ? ' aria-current="true"' : "") + ">" + RS.esc(o.label) + (o.dayCents ? " · " + RS.money(o.dayCents) : "") + "</a>";
      }).join("") + "</div>";
  }

  // An option with no photo of its own shows its group's photo (the share image and product data stay as they are).
  function pagePhoto() {
    if (item.imageUrl || !item.group || !item.group.imageUrl) return item;
    return { imageUrl: item.group.imageUrl, name: item.name };
  }

  // Over 860px: the quote's count and total, with a way back to the quote (shown by CSS only there).
  function quoteRow() {
    var t = RS.quoteTotals();
    return '<div class="rs-box__rev"><span><b>' + RS.esc(t.count) + "</b>" + t.total + '</span><a href="/rentals/quote/">Review quote</a></div>';
  }

  function render() {
    if (!item) {
      $root.innerHTML = '<div class="rs-error">We couldn\'t find that item. <a href="/rentals/">Back to all rentals</a></div>';
      return;
    }
    var d = RS.dates();
    var range = item.range;
    var days = range && range.billedDays;
    var added = RS.inQuote(item.slug);
    var out = item.freeForDates != null && item.freeForDates <= 0;
    var today = new Date().toISOString().slice(0, 10);
    var crumbsDept = '<a href="/rentals/' + encodeURIComponent(item.departmentSlug) + '/">' + RS.esc(item.department) + "</a>";

    var avail = "";
    if (d && item.freeForDates != null) {
      avail = out
        ? '<span style="color:#ffb3bd">Booked for these dates</span>'
        : item.freeForDates === 1
          ? '<span style="color:#f5c46a">Last one available for these dates</span>'
          : '<span style="color:#7ee2ae">' + item.freeForDates + " available for these dates</span>";
    }
    var kind = kindOf(d);
    var sumLine = item.priceOnRequest
      ? '<div class="rs-box__line"><span>Price on request</span></div>'
      : d && days
        ? '<div class="rs-box__line"><span>' + days + " billed day" + (days === 1 ? "" : "s") + " · before tax</span><b>" + RS.money(item.dayCents * days) + "</b></div>"
        : '<div class="rs-box__line"><span>' + (d ? "Billed days need the app · " : "Pick dates for your total") + "</span><b>" + RS.money(item.dayCents) + "<small style=\"font-size:12px;font-weight:400;color:#9ea5b4\"> / day</small></b></div>";

    var kit = item.kit && item.kit.length
      ? '<ul class="rs-kit">' + item.kit.map(function (k) { return "<li>" + RS.esc(k) + "</li>"; }).join("") + "</ul>"
      : "";
    // No kit contents: the whole kit section (heading included) is left out.
    var kitSection = kit ? "<h2>" + (item.isPackage ? "What's in the package" : "What's in the kit") + "</h2>" + kit : "";
    var leftCol = (item.description ? '<p class="rs-desc">' + RS.esc(item.description) + "</p>" : "") + kitSection;
    var specs = item.specs && item.specs.length
      ? '<dl class="rs-specs">' + item.specs.map(function (s) { return "<dt>" + RS.esc(s.label) + "</dt><dd>" + RS.esc(s.value) + "</dd>"; }).join("") + "</dl>"
      : '<p class="rs-muted" style="margin:0">Specs are coming. Questions? Call <a href="tel:+16045668855">(604) 566-8855</a>.</p>';

    var row = function (list, tag) {
      return '<div class="rs-row">' + list.map(function (c) { return RS.cardHTML(c, { tag: tag(c) }); }).join("") + "</div>";
    };
    var rentedWith = item.rentedWith && item.rentedWith.length
      ? '<section class="rs-section" aria-labelledby="pairs"><div><h2 id="pairs">Usually rented with it</h2><div class="rs-section__sub">From past Rainscope orders.</div></div>' +
        row(item.rentedWith, function () { return "Often rented together"; }) + "</section>"
      : "";
    var similar = item.similar && item.similar.length
      ? '<section class="rs-section" aria-labelledby="sim"><div><h2 id="sim">More ' + RS.esc(item.department.toLowerCase()) + '</h2><div class="rs-section__sub">Same job, different trade-off.</div></div>' +
        row(item.similar, function (c) {
          if (!item.dayCents || !c.dayCents) return "";
          var diff = c.dayCents - item.dayCents;
          return diff === 0 ? "Same price" : RS.money(Math.abs(diff)) + (diff < 0 ? " less" : " more") + " a day";
        }) + "</section>"
      : "";

    // Breadcrumbs sit on the row under the header, beside Log in and Quote.
    // Phones: the name sits above the photo and the day rate comes before the options; wider: the name is in the box.
    var phone = mqPhone.matches;
    var nameHTML = '<div class="rs-box__eyebrow">' + RS.esc([item.maker, item.department].filter(Boolean).join(" · ")) + "</div>" +
      "<h1>" + RS.esc(item.name) + "</h1>";
    var ratesHTML = item.priceOnRequest
      ? '<p class="rs-muted" style="margin:8px 0 0">Price on request. Email <a href="mailto:rentals@rainscope.ca">rentals@rainscope.ca</a>.</p>'
      : '<div class="rs-rates">' + rate("day", "Day", RS.money(item.dayCents), "1 pm to 11 am", kind === "day") +
        rate("weekend", "Weekend", RS.money(item.weekendCents), "Fri to Mon", kind === "weekend") +
        rate("week", "7 days", RS.money(item.weekCents), "bills 4 days", kind === "week") + "</div>" +
        '<div class="rs-rates__hint">Tap a rate to pick those dates.' +
        (d && kind === "weekend" ? " Your dates are a weekend: 3 days for the price of 1." : "") +
        (d && kind === "week" && days ? " Your dates bill " + days + " days." : "") + "</div>";
    var crumbs = '<nav class="rs-crumbs" aria-label="Breadcrumb"><a href="/rentals/">Rentals</a><span aria-hidden="true">/</span>' + crumbsDept +
      '<span aria-hidden="true">/</span><span aria-current="page">' + RS.esc(item.name) + "</span></nav>";
    var $crumbs = document.getElementById("rs-crumbs");
    if ($crumbs) $crumbs.innerHTML = crumbs;
    $root.innerHTML = ($crumbs ? "" : crumbs) +
      '<div class="rs-item__top"><div class="rs-item__left">' +
      (phone ? '<div class="rs-item__head">' + nameHTML + "</div>" : "") +
      '<div class="rs-item__photo">' + RS.photo(pagePhoto(), true) + "</div>" +
      '<div class="rs-item__cols">' + (leftCol ? '<div class="rs-item__col">' + leftCol + "</div>" : "") +
      '<div class="rs-item__col"><h2>Specs</h2>' + specs + "</div></div>" +
      '<div class="rs-know"><h2>Good to know</h2><div class="rs-know__grid">' +
      '<div class="rs-know__card"><b>Pickup and return</b><span>Pick up after 1 pm, return before 11 am, at Unit 245, 1868 Glen Drive.</span></div>' +
      '<div class="rs-know__card"><b>Weekends bill 1 day</b><span>Friday pickup to Monday return is one billed day. BC stat holidays join the weekend.</span></div>' +
      '<div class="rs-know__card"><b>A week bills 4 days</b><span>Any 7 days in a row bill at most 4, so longer shoots cost less per day.</span></div>' +
      '<div class="rs-know__card"><b>Questions about this item?</b><span><a href="tel:+16045668855">(604) 566-8855</a> · <a href="mailto:rentals@rainscope.ca">rentals@rainscope.ca</a></span></div>' +
      "</div></div></div>" +
      '<aside class="rs-box" aria-label="Price and dates"><div style="display:flex;flex-direction:column;gap:6px">' +
      (phone ? ratesHTML + groupPicker() : nameHTML + groupPicker() + ratesHTML) +
      "</div>" +
      datesCard(d, out) +
      '<div class="rs-box__cal' + (isCalOpen() ? " is-open" : "") + '" id="rs-i-cal"></div>' +
      '<div class="rs-box__sum">' + (avail ? '<div class="rs-box__avail">' + avail + "</div>" : "") + sumLine +
      '<button type="button" class="rs-cta" id="rs-add" aria-pressed="' + (added ? "true" : "false") + '"' + (out || item.priceOnRequest ? " disabled" : "") + ">" +
      (out ? "Booked for these dates" : added ? "In your quote · remove" : "Add to quote") + "</button>" +
      (RS.lines().length ? quoteRow() : "") + "</div>" +
      '<div class="rs-note" style="text-align:center">Pickup at Unit 245, 1868 Glen Drive · No deposit, card on file</div></aside></div>' +
      rentedWith + similar;

    var chg = document.getElementById("rs-i-change");
    if (chg) chg.addEventListener("click", function () { calOpen = !isCalOpen(); render(); });
    document.getElementById("rs-add").addEventListener("click", function () { RS.toggle(item); });
    RS.calendar(document.getElementById("rs-i-cal"), {
      state: calState,
      onPick: function (r) { calOpen = false; RS.setDates(r); refresh(); },
    });
    $root.querySelectorAll("[data-pick]").forEach(function (b) {
      b.addEventListener("click", function () {
        var r = pickRange(b.getAttribute("data-pick"));
        calState.start = null;
        calState.ym = r.from.slice(0, 7);
        calOpen = false;
        RS.setDates(r);
        refresh();
      });
    });
  }

  $root.addEventListener("click", function (e) {
    var b = e.target.closest("[data-add]");
    if (!b) return;
    var s = b.getAttribute("data-add");
    var c = (item.rentedWith || []).concat(item.similar || []).find(function (x) { return x.slug === s; });
    if (c) RS.toggle(c);
  });
  var calState = {};
  RS.on(render);
  // The name moves between the photo and the box at 600px, so draw again when the width crosses it.
  if (mqPhone.addEventListener) mqPhone.addEventListener("change", render); else mqPhone.addListener(render);

  function refresh() {
    RS.getJSON("/api/rentals/gear/" + encodeURIComponent(slug) + RS.query())
      .then(function (data) {
        item = data;
        RS.setBilledDays(data.range && data.range.billedDays);
        render();
      })
      .catch(function (err) {
        if (err.status === 404) { item = null; render(); }
      });
  }

  render();
  RS.renderBar();
  refresh();
})();
