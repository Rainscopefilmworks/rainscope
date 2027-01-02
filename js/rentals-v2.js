/* Rentals catalog (staging redesign). */
(function () {
  "use strict";
  var RS = window.RS;
  var PAGE = 24;

  var all = [];
  var bySlug = {};
  var departments = [];
  var state = { dept: "all", sub: "", q: "", sort: "popular", shown: PAGE };

  var $grid = document.getElementById("rs-grid");
  var $depts = document.getElementById("rs-depts");
  var $deptBtn = document.getElementById("rs-deptbtn");
  var $deptBtnV = document.getElementById("rs-deptbtn-v");
  var $subChips = document.getElementById("rs-subchips");
  var $status = document.getElementById("rs-status");
  var $q = document.getElementById("rs-q");
  var $sort = document.getElementById("rs-sort");
  var $h1 = document.getElementById("rs-h1");
  var $intro = document.getElementById("rs-intro");

  var params = new URLSearchParams(location.search);
  // Departments are pages (/rentals/lighting/). The server sends their titles and intros in #rs-dept-copy.
  var sentCopy = {};
  try { sentCopy = JSON.parse(document.getElementById("rs-dept-copy").textContent) || {}; } catch (e) { /* server text missing: plain headings */ }
  var deptCopy = sentCopy.depts || {};
  function readUrl() {
    params = new URLSearchParams(location.search);
    var m = location.pathname.match(/^\/rentals\/([^/]+)\/?$/);
    state.dept = m ? decodeURIComponent(m[1]) : params.get("dept") || "all";
    state.sub = params.get("sub") || "";
    state.q = params.get("q") || "";
    $q.value = state.q;
  }
  readUrl();
  function deptPath(slug) { return slug === "all" ? "/rentals/" : "/rentals/" + encodeURIComponent(slug) + "/"; }
  // The title is HTML-escaped in the page source, so let the browser decode it.
  var homeTitle = state.dept === "all" ? document.title : new DOMParser().parseFromString(sentCopy.homeTitle || "", "text/html").body.textContent;

  function skeletons(n) {
    var s = "";
    for (var i = 0; i < n; i++) {
      s += '<div class="rs-skcard" aria-hidden="true"><div class="rs-sk"></div><div class="rs-skcard__b"><div class="rs-sk" style="width:80%"></div><div class="rs-sk" style="width:40%"></div></div></div>';
    }
    return s;
  }

  // Search folds a field into its words (lowercase, split on anything that isn't a letter or digit).
  // tails[i] is the words from i on, run together, so "cstand" finds `40" C-Stand` from its word "c".
  function fieldOf(text) {
    var ws = String(text).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean), tails = [];
    for (var i = 0; i < ws.length; i++) tails.push(ws.slice(i).join(""));
    return { ws: ws, tails: tails };
  }
  function prepSearch(x) {
    x._d = fieldOf(x.department);
    x._f = [fieldOf(x.name)];
    if (x.isGroup) x._f = x._f.concat(x.options.map(function (o) { return fieldOf(x.name + " " + o.label + " " + o.item.name); }));
  }
  function hitsSquashed(f, qs) { return f.tails.some(function (t) { return t.indexOf(qs) === 0; }); }
  function hitsWords(f, qw) {
    return qw.every(function (w) { return w.length >= 2 ? f.ws.some(function (u) { return u.indexOf(w) === 0; }) : f.ws.indexOf(w) >= 0; });
  }
  function matchesSearch(x, raw, qw, qs) {
    if (x.name.toLowerCase().indexOf(raw) >= 0 || (x._s || "").indexOf(raw) >= 0 || x.department.toLowerCase().indexOf(raw) >= 0) return true;
    if (x._f.some(function (f) { return hitsSquashed(f, qs); }) || hitsSquashed(x._d, qs)) return true;
    return qw.length >= 2 && x._f.some(function (f) { return hitsWords(f, qw); });
  }

  function filtered() {
    var raw = state.q.trim().toLowerCase();
    var qw = fieldOf(raw).ws, qs = qw.join("");
    var list = all.filter(function (x) {
      return (state.dept === "all" || x.departmentSlug === state.dept) &&
        (!state.sub || x.subcategorySlug === state.sub) &&
        (!qs || matchesSearch(x, raw, qw, qs));
    });
    var by = {
      popular: function (a, b) { return (b.timesRented || 0) - (a.timesRented || 0) || a._i - b._i; },
      low: function (a, b) { return (a.dayCents || 1e12) - (b.dayCents || 1e12); },
      high: function (a, b) { return (b.dayCents || 0) - (a.dayCents || 0); },
      name: function (a, b) { return a.name.localeCompare(b.name); },
    }[state.sort];
    // Gear that is booked for the chosen dates goes to the end.
    return list.sort(function (a, b) {
      var ao = a.freeForDates != null && a.freeForDates <= 0 ? 1 : 0;
      var bo = b.freeForDates != null && b.freeForDates <= 0 ? 1 : 0;
      return ao - bo || by(a, b);
    });
  }

  function renderDepts() {
    var total = all.length;
    var rows = [{ slug: "all", name: "All gear", count: total }].concat(departments);
    $depts.innerHTML = rows.map(function (d) {
      var open = state.dept === d.slug;
      var html = '<a class="rs-dept" href="' + RS.esc(deptPath(d.slug)) + '" data-dept="' + RS.esc(d.slug) + '"' +
        (open && !state.sub ? ' aria-current="page"' : "") + (open ? ' aria-expanded="true"' : "") + "><span>" + RS.esc(d.name) +
        '</span><span class="rs-dept__n">' + d.count + "</span></a>";
      // The open department lists its subcategories right under it.
      if (open && d.subcategories && d.subcategories.length) {
        html += '<div class="rs-subs">' + d.subcategories.map(function (s) {
          return '<button type="button" class="rs-dept rs-dept--sub" data-dept="' + RS.esc(d.slug) + '" data-sub="' + RS.esc(s.slug) + '"' +
            (state.sub === s.slug ? ' aria-current="page"' : "") + "><span>" + RS.esc(s.name) +
            '</span><span class="rs-dept__n">' + s.count + "</span></button>";
        }).join("") + "</div>";
      }
      return html;
    }).join("");
    $q.placeholder = "Search " + total + " items";
    // Phones: a button names the open department and opens the list; its subcategories sit in a row under it.
    // Mirrors deptButtonHTML() and subChipsHTML() in lib/rentals-pages.js: change both together.
    var cur = rows.find(function (d) { return d.slug === state.dept; }) || rows[0];
    if ($deptBtnV) $deptBtnV.innerHTML = RS.esc(cur.name) + ' <span class="rs-dept__n">' + cur.count + "</span>";
    if ($subChips) {
      var subs = cur.slug !== "all" && cur.subcategories && cur.subcategories.length ? cur.subcategories : null;
      $subChips.hidden = !subs;
      $subChips.innerHTML = !subs ? "" :
        '<a class="rs-dept" href="' + RS.esc(deptPath(cur.slug)) + '" data-dept="' + RS.esc(cur.slug) + '"' + (state.sub ? "" : ' aria-current="page"') +
        '><span>All</span><span class="rs-dept__n">' + cur.count + "</span></a>" +
        subs.map(function (s) {
          return '<button type="button" class="rs-dept rs-dept--sub" data-dept="' + RS.esc(cur.slug) + '" data-sub="' + RS.esc(s.slug) + '"' +
            (state.sub === s.slug ? ' aria-current="page"' : "") + "><span>" + RS.esc(s.name) + '</span><span class="rs-dept__n">' + s.count + "</span></button>";
        }).join("");
    }
  }

  // The rental questions belong to /rentals/ only. Department pages are sent without them, so they are fetched when a visitor goes back to all gear.
  var faqLoading = false;
  function faq() {
    var el = document.querySelector(".rs-faq");
    if (state.dept !== "all") { if (el) el.hidden = true; return; }
    if (el) { el.hidden = false; return; }
    if (faqLoading) return;
    faqLoading = true;
    fetch("/rentals/").then(function (r) { return r.ok ? r.text() : ""; }).then(function (html) {
      var f = new DOMParser().parseFromString(html, "text/html").querySelector(".rs-faq");
      var info = document.querySelector(".rs-info");
      if (f && info && !document.querySelector(".rs-faq")) info.parentNode.insertBefore(document.importNode(f, true), info);
      var now = document.querySelector(".rs-faq");
      if (now) now.hidden = state.dept !== "all";
    }).catch(function () { /* no questions this time */ }).then(function () { faqLoading = false; });
  }

  function heading() {
    faq();
    var d = departments.find(function (x) { return x.slug === state.dept; });
    var sub = d && state.sub && (d.subcategories || []).find(function (x) { return x.slug === state.sub; });
    var $title = document.getElementById("rs-title");
    var copy = d && deptCopy[d.slug];
    if ($title) $title.innerHTML = sub ? RS.esc(sub.name) : d ? RS.esc(d.name) + '<span class="rs-wide"> rentals in Vancouver</span>' : "All gear";
    if ($intro) { $intro.textContent = copy ? copy.intro : ""; $intro.hidden = !copy || Boolean(sub); }
    document.title = copy ? copy.title : homeTitle || "Rentals in Vancouver | Rainscope";
    $h1.textContent = sub ? sub.name + " rentals in Vancouver" : d ? (copy && copy.h1) || d.name + " rentals in Vancouver" : "Lighting, grip and camera rentals in Vancouver";
  }

  // All gear: the first `shown` cards are visible and the rest are rendered hidden. A department shows every card.
  function renderGrid() {
    var list = filtered();
    var limit = state.dept === "all" ? state.shown : list.length;
    $grid.innerHTML = list.map(function (c, i) { return RS.cardHTML(c, { hidden: i >= limit }); }).join("");
    renderStatus(list);
  }

  function renderStatus(list) {
    var shown = state.dept === "all" ? Math.min(state.shown, list.length) : list.length;
    if (!list.length) {
      $status.innerHTML = 'Nothing matches. Try another word, or <a href="mailto:rentals@rainscope.ca?subject=Sub-rental%20request">ask us to sub-rent it</a>.';
    } else if (shown < list.length) {
      $status.innerHTML = '<button type="button" class="rs-btn rs-btn--ghost" id="rs-more">Show more</button>';
    } else {
      $status.textContent = list.length > PAGE ? "That's all " + list.length + " items." : "";
    }
  }

  // Reveals the next PAGE hidden cards in place (no re-render, so picker choices, the quote and the scroll position stay).
  // Focus moves to the first new card's name, without scrolling.
  function showMore() {
    var hidden = $grid.querySelectorAll(".rs-card[hidden]");
    if (!hidden.length) return;
    var n = Math.min(PAGE, hidden.length);
    for (var i = 0; i < n; i++) hidden[i].removeAttribute("hidden");
    state.shown += n;
    renderStatus(filtered());
    var name = hidden[0].querySelector(".rs-card__name a");
    if (name) name.focus({ preventScroll: true });
  }

  function syncUrl() {
    var p = new URLSearchParams(location.search);
    p.delete("dept");
    if (state.sub && state.dept !== "all") p.set("sub", state.sub); else p.delete("sub");
    if (state.q) p.set("q", state.q); else p.delete("q");
    var s = p.toString();
    history.replaceState(null, "", deptPath(state.dept) + (s ? "?" + s : ""));
  }

  var keep = 0; // cards the server showed (visible ones only): show at least that many first, so the page doesn't shrink
  function reset() {
    var wasSent = keep > 0;
    state.shown = keep || PAGE;
    keep = 0;
    syncUrl();
    heading();
    renderDepts();
    renderGrid();
    if (wasSent) $grid.querySelectorAll(".rs-in").forEach(function (el) { el.classList.remove("rs-in"); }); // already on screen: no fade-in
  }

  // ---------- Dates ----------
  var $dateBtn = document.getElementById("rs-datebtn");
  var $datePanel = document.getElementById("rs-dates");
  var lastRange = null;

  function renderDateBtn() {
    var d = RS.dates();
    var main = $dateBtn.querySelector(".rs-datebtn__main");
    var sub = $dateBtn.querySelector(".rs-datebtn__sub");
    if (!d) {
      main.textContent = "Pick your dates";
      sub.textContent = "";
      sub.hidden = true;
      return;
    }
    main.textContent = RS.shortDate(d.from) + " → " + RS.shortDate(d.to);
    var days = lastRange && lastRange.billedDays;
    sub.textContent = days ? days + " billed day" + (days === 1 ? "" : "s") : "";
    sub.hidden = !days;
  }

  var sideCal = { state: {} };
  function closeDates() {
    $datePanel.classList.remove("is-open");
    $dateBtn.setAttribute("aria-expanded", "false");
  }
  $dateBtn.addEventListener("click", function () {
    var open = !$datePanel.classList.contains("is-open");
    $datePanel.classList.toggle("is-open", open);
    $dateBtn.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) {
      sideCal.state.start = null;
      var d = RS.dates();
      sideCal.state.ym = d ? d.from.slice(0, 7) : null;
      RS.calendar(document.getElementById("rs-dates-cal"), {
        state: sideCal.state,
        onPick: function (r) { RS.setDates(r); closeDates(); load(); },
      });
    }
  });
  document.getElementById("rs-dates-clear").addEventListener("click", function () {
    RS.setDates(null);
    closeDates();
    load();
  });

  // ---------- Events ----------
  function openDepts(open) {
    $depts.classList.toggle("is-open", open);
    if ($deptBtn) $deptBtn.setAttribute("aria-expanded", open ? "true" : "false");
  }
  if ($deptBtn) $deptBtn.addEventListener("click", function () { openDepts(!$depts.classList.contains("is-open")); });
  function pickDept(e) {
    var b = e.target.closest("[data-dept]");
    if (!b || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // open in a new tab as usual
    if (!all.length) return; // gear not loaded yet: follow the link
    e.preventDefault();
    openDepts(false);
    var dept = b.getAttribute("data-dept");
    if (dept !== state.dept) history.pushState(null, "", deptPath(dept) + location.search);
    state.dept = dept;
    state.sub = b.getAttribute("data-sub") || "";
    window.scrollTo(0, 0);
    reset();
  }
  $depts.addEventListener("click", pickDept);
  if ($subChips) $subChips.addEventListener("click", pickDept);
  window.addEventListener("popstate", function () {
    if (!all.length) { load(); return; }
    readUrl();
    reset();
  });
  var t;
  $q.addEventListener("input", function () {
    clearTimeout(t);
    t = setTimeout(function () { state.q = $q.value; reset(); }, 150);
  });
  $sort.addEventListener("change", function () { state.sort = $sort.value; reset(); });
  $grid.addEventListener("click", function (e) {
    var b = e.target.closest("[data-add]");
    if (!b) return;
    if (b.hasAttribute("data-booked")) { RS.notify("That one is booked for your dates. Pick other dates, or another item."); return; }
    var c = bySlug[b.getAttribute("data-add")];
    if (c) RS.toggle(c);
  });
  $grid.addEventListener("change", function (e) {
    var s = e.target.closest("select[data-opts]");
    if (!s) return;
    var g = all.find(function (x) { return x.slug === s.getAttribute("data-opts"); });
    if (g) RS.groupChange(s, g);
  });
  $status.addEventListener("click", function (e) { if (e.target.id === "rs-more") showMore(); });
  // Dates changed: availability changes, so re-render the grid from the first page.
  // Only the quote changed: flip the add buttons in place (no fade-in replay, no layout shift).
  var viewKey = JSON.stringify([RS.dates()]);
  RS.on(function () {
    if (!all.length) return;
    var k = JSON.stringify([RS.dates()]);
    if (k !== viewKey) { viewKey = k; state.shown = PAGE; renderGrid(); }
    else RS.syncAddButtons($grid);
  });

  // ---------- Load ----------
  function load() {
    // The server already sent this page's cards: keep them on screen until the live list arrives.
    var sent = all.length ? 0 : $grid.querySelectorAll(".rs-card:not([hidden])").length;
    if (sent) keep = Math.max(PAGE, sent);
    else $grid.innerHTML = skeletons(10);
    $status.textContent = "";
    RS.getJSON("/api/rentals/catalog" + RS.query())
      .then(function (data) {
        var items = (data.items || []).map(function (x, i) { x._i = i; return x; });
        bySlug = {};
        items.forEach(function (x) { bySlug[x.slug] = x; });
        all = items.slice();
        // Gear types the app puts in a group show as one card with a picker. A group needs two or more
        // options that are on the list (free accessories are already filtered out above this).
        (data.groups || []).forEach(function (g) {
          var opts = (g.options || []).map(function (o) { return bySlug[o.slug] ? { item: bySlug[o.slug], label: o.label || bySlug[o.slug].name } : null; })
            .filter(Boolean).sort(function (a, b) { return (a.item.dayCents || 0) - (b.item.dayCents || 0); });
          if (opts.length < 2) return;
          var inGroup = {};
          opts.forEach(function (o) { inGroup[o.item.slug] = true; });
          all = all.filter(function (x) { return !inGroup[x.slug]; });
          var f = opts[0].item;
          all.push({
            isGroup: true, slug: "group-" + g.slug, name: g.name, optionLabel: g.optionLabel, options: opts, imageUrl: g.imageUrl || null,
            department: f.department, departmentSlug: f.departmentSlug, subcategorySlug: f.subcategorySlug,
            dayCents: f.dayCents, timesRented: opts.reduce(function (n, o) { return n + (o.item.timesRented || 0); }, 0), _i: f._i,
            freeForDates: opts.some(function (o) { return o.item.freeForDates == null || o.item.freeForDates > 0; }) ? 1 : 0,
            _s: opts.map(function (o) { return (o.label + " " + o.item.name).toLowerCase(); }).join(" "),
          });
        });
        all.forEach(prepSearch);
        departments = data.departments || [];
        if (state.dept !== "all" && !departments.some(function (d) { return d.slug === state.dept; })) { state.dept = "all"; state.sub = ""; }
        var curDept = departments.find(function (d) { return d.slug === state.dept; });
        if (state.sub && !(curDept && (curDept.subcategories || []).some(function (x) { return x.slug === state.sub; }))) state.sub = "";
        lastRange = data.range;
        RS.setBilledDays(data.range && data.range.billedDays);
        renderDateBtn();
        reset();
      })
      .catch(function (err) {
        $grid.innerHTML = "";
        $status.innerHTML = '<div class="rs-error">Couldn\'t load the gear list (' + RS.esc(err.message) +
          '). Try again, or email <a href="mailto:rentals@rainscope.ca">rentals@rainscope.ca</a>.</div>';
      });
  }

  renderDateBtn();
  RS.renderBar();
  load();
})();
