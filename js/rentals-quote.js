/* Quote page (staging). Two steps on one page:
     1. Gear and dates: the items with quantities, the dates, and the estimate. "Continue".
     2. Your details: a short form, with a compact list of the gear kept on screen so people can
        check it before they send. "Book now" confirms the booking and reserves the gear at once.
   Prices, billed days, tax and availability come from the app (POST /api/rentals/booking/quote);
   the booking itself is POST /api/rentals/booking/order. Layout pieces are separate functions so
   the design can change without touching the data flow. */
(function () {
  "use strict";
  var RS = window.RS;
  var $left = document.getElementById("rs-q-left");
  var $est = document.getElementById("rs-q-est");
  var $recs = document.getElementById("rs-q-recs");
  var $bar = document.getElementById("rs-q-bar");
  var recHTML = "";
  var $ok = document.getElementById("rs-ok-root");

  var step = location.hash === "#details" ? 2 : 1;
  var answer = null; // last quote answer from the app
  var lastIns = null; // the insurance notice that went with the quote that was booked
  var quoteErr = null; // { message } when the quote call failed
  var dateErrors = []; // app errors about pickup / return
  var shortNotice = null; // { message, contact } when the app refuses a same-day or next-day pickup
  var code = read("rs_code_v2", ""); // the discount code the client typed (the app checks it and says what it does)
  var codeDraft = ""; // what is typed in the box but not applied yet
  var codeErr = "";
  var loading = false;
  var sending = false;
  var formErrors = {};
  var form = read("rs_form_v2", { name: "", email: "", phone: "", company: "", notes: "", terms: false });

  function read(k, f) { try { var v = JSON.parse(sessionStorage.getItem(k)); return v == null ? f : v; } catch (e) { return f; } }
  function write(k, v) { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } }

  function money2(c) { return "$" + (c / 100).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  var ICON_ARROW = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#0094c6" stroke-width="2" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';

  function payload() {
    var d = RS.dates();
    return {
      pickup: d ? d.from : "",
      return: d ? d.to : "",
      items: RS.lines().map(function (l) { return { slug: l.slug, qty: l.qty || 1 }; }),
      code: code || undefined,
    };
  }

  // The app refuses same-day and next-day pickups (and orders after 3 pm count as the next day) with
  // HTTP 200, ok:false and an error { field: "pickup", code: "short_notice" }. Nothing is reserved.
  // Apps that don't send this yet simply never set shortNotice, so everything works as before.
  var CONTACT_FALLBACK = { phone: "(604) 566-8855", email: "rentals@rainscope.ca" };
  function findShortNotice(data) {
    var errs = data && data.errors;
    if (!errs || !errs.length) return null;
    for (var i = 0; i < errs.length; i++) {
      if (errs[i] && errs[i].code === "short_notice") {
        var c = data.contact || {};
        return {
          message: errs[i].message || "Same-day and next-day pickups can\u2019t be booked online. Please call or email us and we\u2019ll do our best to fit you in.",
          phone: typeof c.phone === "string" && c.phone ? c.phone : CONTACT_FALLBACK.phone,
          email: typeof c.email === "string" && /^[^\s@<>"]+@[^\s@<>"]+$/.test(c.email) ? c.email : CONTACT_FALLBACK.email,
        };
      }
    }
    return null;
  }
  function shortNoticeHTML() {
    if (!shortNotice) return "";
    var tel = shortNotice.phone.replace(/[^\d+]/g, "");
    return '<div class="rs-q__short" role="alert" data-testid="short-notice"><b>This pickup can\u2019t be booked online</b>' +
      "<p>" + RS.esc(shortNotice.message) + "</p>" +
      '<p class="rs-q__shortlinks"><a href="tel:' + RS.esc(tel) + '">Call ' + RS.esc(shortNotice.phone) + '</a>' +
      '<a href="mailto:' + RS.esc(shortNotice.email) + '">Email ' + RS.esc(shortNotice.email) + "</a></p></div>";
  }

  function post(path, body) {
    return fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      .then(function (r) {
        return r.json().catch(function () { return { ok: false, errors: [{ field: "form", message: "HTTP " + r.status }] }; });
      });
  }

  // ---------- Quote ----------
  var seq = 0;
  function requote() {
    var p = payload();
    answer = null; quoteErr = null; dateErrors = []; shortNotice = null;
    if (!p.items.length || !p.pickup) { render(); return; }
    loading = true; render();
    var mine = ++seq;
    post("/api/rentals/booking/quote", p).then(function (data) {
      if (mine !== seq) return;
      loading = false;
      if (data && data.ok) {
        answer = data;
        if (data.discount) codeErr = "";
        RS.setBilledDays(data.days);
      } else {
        var errs = (data && data.errors) || [{ field: "form", message: "Couldn't price this quote." }];
        shortNotice = findShortNotice(data);
        if (shortNotice) errs = errs.filter(function (e) { return e.code !== "short_notice"; });
        var bad = errs.filter(function (e) { return e.field === "code"; })[0];
        if (bad && code) {
          // The app doesn't accept the code: say why, drop it, and price the booking without it.
          codeErr = /account credit/i.test(bad.message) ? "That code is account credit, not a discount code. Sign in to your account and add it there, then it comes off your next invoice. Trouble? Email rentals@rainscope.ca." : bad.message; code = ""; write("rs_code_v2", ""); lastSig = JSON.stringify(payload()); requote(); return;
        }
        dateErrors = errs.filter(function (e) { return e.field === "pickup" || e.field === "return"; });
        var other = errs.filter(function (e) { return e.field !== "pickup" && e.field !== "return"; });
        if (other.length) quoteErr = { message: other.map(function (e) { return e.message; }).join(" ") };
      }
      render();
    }).catch(function (e) {
      if (mine !== seq) return;
      loading = false; quoteErr = { message: "We couldn't reach the booking service (" + e.message + ")." }; render();
    });
  }

  function itemAnswer(slug) {
    if (!answer || !answer.items) return null;
    for (var i = 0; i < answer.items.length; i++) if (answer.items[i].slug === slug) return answer.items[i];
    return null;
  }

  // ---------- Pieces ----------
  function datesStrip() {
    var d = RS.dates();
    var chip = answer ? '<span class="rs-q__chip">' + answer.days + " billed day" + (answer.days === 1 ? "" : "s") + "</span>" : "";
    var today = new Date().toISOString().slice(0, 10);
    return (
      '<section class="rs-q__panel rs-q__dates" aria-label="Dates">' +
      (d
        ? '<div class="rs-q__datepair"><div><div class="rs-q__k">Pickup · after 1 pm</div><div class="rs-q__v">' + RS.fmtDate(d.from) + "</div></div>" + ICON_ARROW +
          '<div><div class="rs-q__k">Return · before 11 am</div><div class="rs-q__v">' + RS.fmtDate(d.to) + "</div></div>" + chip +
          '<details class="rs-q__change rs-q__change--pop"><summary>Change</summary>' +
          '<div class="rs-q__pop" role="dialog" aria-label="Change dates"><div class="rs-q__dateform" id="rs-q-cal"></div></div></details></div>'
        : '<div class="rs-q__datepair"><div class="rs-q__v">Pick your dates to see the price and what\'s free.</div></div>' +
          '<div class="rs-q__dateform" id="rs-q-cal"></div>') +
      shortNoticeHTML() +
      (dateErrors.length ? '<div class="rs-q__err" role="alert">' + dateErrors.map(function (e) { return RS.esc(e.message); }).join("<br>") + "</div>" : "") +
      "</section>"
    );
  }

  document.addEventListener("click", function (e) {
    if (e.target.closest && e.target.closest(".rs-q__change--pop > summary")) RS.loadClosed(60000); // opening the calendar: read the earliest pickup again
    var pop = document.querySelector(".rs-q__change--pop[open]");
    // The calendar redraws on the first tap, so a detached target was inside it.
    if (pop && e.target.isConnected && !pop.contains(e.target)) pop.removeAttribute("open");
  });
  document.addEventListener("keydown", function (e) {
    var pop = document.querySelector(".rs-q__change--pop[open]");
    if (pop && e.key === "Escape") { pop.removeAttribute("open"); pop.querySelector("summary").focus(); }
  });

  function itemRow(l, compact) {
    var a = itemAnswer(l.slug);
    var amount = a && a.ok ? a.amount.display : loading ? "…" : "";
    var warn = a && !a.ok ? '<div class="rs-q__warn">' + RS.esc(a.message || "Not available for these dates.") + "</div>" : "";
    var img = l.imageUrl ? '<img src="' + RS.esc(RS.thumb(l.imageUrl)) + '" alt="">' : '<span class="rs-q__ph"></span>';
    if (compact) {
      return '<div class="rs-q__mini">' + img + '<span class="rs-q__mininame">' + (l.qty > 1 ? l.qty + " × " : "") + RS.esc(l.name) + "</span><span>" + amount + "</span></div>";
    }
    return (
      '<div class="rs-q__row">' +
      '<div class="rs-q__item">' + img + '<div style="min-width:0"><a class="rs-q__name" href="' + RS.esc(l.url) + '">' + RS.esc(l.name) + "</a>" +
      '<div class="rs-q__sub">' + RS.money(l.dayCents) + "/day</div>" + warn + "</div></div>" +
      '<div class="rs-q__qty"><button type="button" data-qty="-1" data-slug="' + RS.esc(l.slug) + '" aria-label="Fewer ' + RS.esc(l.name) + '">−</button><span>' + (l.qty || 1) +
      '</span><button type="button" data-qty="1" data-slug="' + RS.esc(l.slug) + '" aria-label="More ' + RS.esc(l.name) + '">+</button></div>' +
      '<span class="rs-q__amt">' + amount + "</span>" +
      '<button type="button" class="rs-x" data-remove="' + RS.esc(l.slug) + '" aria-label="Remove ' + RS.esc(l.name) + '"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"></path></svg></button>' +
      "</div>"
    );
  }

  function itemsPanel() {
    var ls = RS.lines();
    return (
      '<section class="rs-q__panel rs-q__items" aria-label="Items">' +
      ls.map(function (l) { return itemRow(l, false); }).join("") +
      '<a class="rs-q__more" href="/rentals/">+ Add more gear</a></section>'
    );
  }

  // The card fee comes from the app (answer.cardFee = { percent, creditOnly }, or null when it is off).
  // No fee in the answer means nothing is said about one.
  function cardFeeNote() {
    var f = answer && answer.cardFee;
    if (!f || !(f.percent > 0)) return "";
    return " · " + (f.creditOnly ? "credit card adds " : "card adds ") + f.percent + "%";
  }

  function counts() {
    var ls = RS.lines();
    var n = ls.reduce(function (s, l) { return s + (l.qty || 1); }, 0);
    return n + " item" + (n === 1 ? "" : "s") + (answer ? " · " + answer.days + " billed day" + (answer.days === 1 ? "" : "s") : "") + cardFeeNote();
  }

  // The $6,000 rule: the app says when the gear is worth more than the threshold to replace. A notice, never a block.
  function insuranceNotice(ins) {
    if (!ins || !ins.required || !ins.message) return "";
    var link = typeof ins.policyUrl === "string" && ins.policyUrl.indexOf("https://gearpolicy.ca/") === 0
      ? ' <a href="' + RS.esc(ins.policyUrl) + '" target="_blank" rel="noopener">Get gear insurance</a>' : "";
    return '<div class="rs-q__ins" role="note"><b>Insurance needed</b> ' + RS.esc(ins.message) + link + "</div>";
  }

  // "Have a discount code?": the app checks the code and prices it, the site only passes it along.
  function codeBox() {
    if (!RS.dates() || !RS.lines().length) return "";
    if (code && answer && answer.discount) {
      return '<div class="rs-q__brk" data-testid="code-applied"><span>Code ' + RS.esc(answer.discount.code) + " applied</span>" +
        '<button type="button" class="rs-q__link" id="rs-code-remove" style="background:none;border:0;padding:0;color:inherit;text-decoration:underline;cursor:pointer;font:inherit">Remove</button></div>';
    }
    if (code) return "";
    return '<form class="rs-q__code" id="rs-code-form" style="display:flex;gap:8px;margin:0 0 10px">' +
      '<input id="rs-code-input" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="30" placeholder="Discount code" value="' + RS.esc(codeDraft) + '" aria-label="Discount code">' +
      '<button type="submit" class="rs-btn rs-btn--ghost" id="rs-code-apply">Apply</button></form>' +
      (codeErr ? '<div class="rs-q__ferr" role="alert" style="margin:-4px 0 10px">' + RS.esc(codeErr) + "</div>" : "");
  }

  // The words used when there is no total yet. The card and the pinned bar both use them.
  var NOTE = {
    dates: "Pick dates to see your total.",
    short: "Pick a later pickup date to see your total, or call or email us.",
    none: "Add gear to see your total.",
    blocked: "Some items can't be booked for these dates.",
  };
  function pending() {
    if (!RS.dates()) return { text: NOTE.dates };
    if (loading && !answer) return { loading: true };
    if (quoteErr) return { text: quoteErr.message, err: true };
    if (shortNotice) return { text: NOTE.short };
    if (!answer) return { text: NOTE.none };
    return null;
  }
  function canContinue() { return !!(answer && answer.available && !loading && !shortNotice); }

  function totalBlock() {
    var p = pending();
    if (p && p.loading) return '<div class="rs-sk" style="height:56px;border-radius:3px"></div>';
    if (p && p.err) return '<div class="rs-q__err" role="alert">' + RS.esc(p.text) + "</div>";
    if (p) return '<p class="rs-q__muted">' + p.text + "</p>";
    var rows = "";
    if (answer.discount) rows += '<div class="rs-q__brk"><span>Code discount (' + answer.discount.percent + "% off)</span><span>−" + answer.discount.amount.display + "</span></div>";
    if (answer.subtotal) rows += '<div class="rs-q__brk"><span>Subtotal</span><span>' + answer.subtotal.display + "</span></div>";
    (answer.taxes || []).forEach(function (t) {
      rows += '<div class="rs-q__brk"><span>' + RS.esc(t.name) + " " + t.rate + "%</span><span>" + t.display + "</span></div>";
    });
    return (rows ? '<div class="rs-q__brks">' + rows + "</div>" : "") +
      '<div class="rs-q__total"><span>Total, tax incl.</span><span>' + answer.total.display + '</span></div><div class="rs-q__muted">' + counts() + "</div>" + insuranceNotice(answer.insurance);
  }

  // Under 600px the pinned bar under the page shows the total and Continue instead (see render).
  function barHTML() {
    var p = pending(), left;
    if (p && p.loading) left = '<span class="rs-q__bark">Total, tax incl.</span><span class="rs-q__barv">\u2026</span>';
    else if (p && p.text === NOTE.none && dateErrors.length) left = '<p class="rs-q__barmsg is-err">' + dateErrors.map(function (e) { return RS.esc(e.message); }).join(" ") + "</p>";
    else if (p) left = '<p class="rs-q__barmsg' + (p.err ? " is-err" : "") + '">' + RS.esc(p.text) + "</p>";
    else if (!answer.available) left = '<p class="rs-q__barmsg">' + NOTE.blocked + "</p>";
    else left = '<span class="rs-q__bark">Total, tax incl.</span><span class="rs-q__barv">' + answer.total.display + "</span>";
    return '<div class="rs-q__barl">' + left + "</div>" +
      '<button type="button" class="rs-cta" data-continue="1"' + (canContinue() ? "" : " disabled") + ">Continue to your details</button>";
  }

  // Right-hand panel. Step 1: total and Continue. Step 2: the booking summary beside the button.
  function estimate() {
    var canGo = canContinue();
    var blocked = answer && !answer.available && !loading
      ? '<div class="rs-q__warn" style="text-align:center">' + NOTE.blocked + "</div>" : "";
    var d1 = RS.dates();
    if (step === 1) {
      return '<div class="rs-q__sumhead"><b>Your quote</b></div>' +
        (d1 ? '<div class="rs-q__when"><b>' + RS.fmtDate(d1.from) + '</b> after 1 pm → <b>' + RS.fmtDate(d1.to) + "</b> before 11 am</div>" : "") +
        '<div class="rs-q__minis">' + RS.lines().map(function (l) { return itemRow(l, true); }).join("") + "</div>" +
        '<div class="rs-q__sep"></div>' + codeBox() + totalBlock() +
        '<button type="button" class="rs-cta" data-continue="1"' + (canGo ? "" : " disabled") + ">Continue to your details</button>" + blocked +
        '<div class="rs-q__muted" style="text-align:center">Nothing is booked until you press Book now on the next step.</div>';
    }
    var d = RS.dates();
    return '<div class="rs-q__sumhead"><b>Your booking</b><a href="#gear" data-step="1">Edit</a></div>' +
      (d ? '<div class="rs-q__when"><b>' + RS.fmtDate(d.from) + '</b> after 1 pm → <b>' + RS.fmtDate(d.to) + "</b> before 11 am</div>" : "") +
      '<div class="rs-q__minis">' + RS.lines().map(function (l) { return itemRow(l, true); }).join("") + "</div>" +
      '<div class="rs-q__sep"></div>' + codeBox() + totalBlock() +
      '<label class="rs-q__terms"><input type="checkbox" name="terms" form="rs-q-form"' + (form.terms ? " checked" : "") + "> I agree to the rental terms and privacy policy</label>" +
      (formErrors.terms ? '<span class="rs-q__ferr">' + RS.esc(formErrors.terms) + "</span>" : "") +
      '<button type="submit" form="rs-q-form" class="rs-cta" id="rs-q-send"' + (canGo && !sending ? "" : " disabled") + ">" + (sending ? "Booking…" : "Book now") + "</button>" + blocked +
      '<div class="rs-q__muted" style="text-align:center">Your gear is booked and reserved the moment you press Book now.</div>';
  }

  function field(name, label, type, extra) {
    var err = formErrors[name];
    return '<label class="rs-q__field">' + label +
      '<input name="' + name + '" type="' + type + '" value="' + RS.esc(form[name] || "") + '"' + (extra || "") + (err ? ' aria-invalid="true"' : "") + ">" +
      (err ? '<span class="rs-q__ferr ph-no-capture">' + RS.esc(err) + "</span>" : "") + "</label>";
  }

  function detailsForm() {
    return (
      '<h1 class="rs-visually-hidden">Your details</h1>' +
      '<form class="rs-q__panel rs-q__form" id="rs-q-form" novalidate>' +
      '<div class="rs-q__formhead"><a href="#gear" data-step="1">← Back to your gear</a></div>' +
      '<div class="rs-q__fields">' +
      field("name", "Full name", "text", ' autocomplete="name" required') +
      field("email", "Email", "email", ' autocomplete="email" required') +
      field("phone", "Phone", "tel", ' autocomplete="tel" required') +
      field("company", "Company (optional)", "text", ' autocomplete="organization"') +
      "</div>" +
      '<label class="rs-q__field">Notes for the shop<textarea name="notes" rows="2" placeholder="Project name, PO number, who is picking up">' + RS.esc(form.notes) + "</textarea></label>" +
      shortNoticeHTML() +
      (formErrors.form ? '<div class="rs-q__err ph-no-capture" role="alert">' + RS.esc(formErrors.form) + "</div>" : "") +
      "</form>"
    );
  }

  // ---------- Render ----------
  var calState = {};
  function render() {
    var ls = RS.lines();
    document.querySelectorAll("[data-stepdot]").forEach(function (el) {
      var n = +el.getAttribute("data-stepdot");
      el.classList.toggle("is-on", n === step);
      el.classList.toggle("is-done", n < step);
      el.querySelector("i").textContent = n < step ? "✓" : String(n);
    });
    if (!ls.length) {
      $left.innerHTML = '<h1 class="rs-q__h1">Your gear</h1><section class="rs-q__panel" style="padding:24px"><p style="margin:0 0 12px">Your quote is empty.</p><a class="rs-btn" href="/rentals/" style="display:inline-flex;align-items:center">Browse gear</a></section>';
      $est.innerHTML = "";
      $est.hidden = true;
      $recs.innerHTML = "";
      $bar.hidden = true;
      setBarRoom(false);
      return;
    }
    $est.hidden = false;
    if (step === 1) {
      $left.innerHTML = '<h1 class="rs-visually-hidden" id="gear">Your gear</h1>' + datesStrip() + itemsPanel();
      RS.calendar(document.getElementById("rs-q-cal"), { state: calState, onPick: function (r) { RS.setDates(r); } });
      $recs.innerHTML = recHTML;
    } else {
      $left.innerHTML = detailsForm();
      $recs.innerHTML = "";
    }
    $est.innerHTML = estimate();
    $bar.hidden = step !== 1;
    $bar.innerHTML = step === 1 ? barHTML() : "";
    setBarRoom(step === 1);
  }

  // The page gets room at the bottom for the bar only while it shows (phones; see rentals-v2.css).
  function setBarRoom(on) {
    if (!document.body) return;
    document.body.classList.toggle("rs-q--bar", on);
    if (on && $bar.offsetHeight) document.body.style.setProperty("--qbar-h", $bar.offsetHeight + "px");
  }

  // ---------- Recommendations (under the list, step 1) ----------
  var recPool = {};
  function loadRecs() {
    var ls = RS.lines();
    if (!ls.length || step !== 1) { recHTML = ""; if ($recs) $recs.innerHTML = ""; return; }
    var have = {};
    ls.forEach(function (l) { have[l.slug] = true; });
    RS.getJSON("/api/rentals/gear/" + encodeURIComponent(ls[0].slug) + RS.query()).then(function (item) {
      var pool = (item.rentedWith || []).concat(item.similar || []).filter(function (c) {
        if (have[c.slug]) return false;
        if (c.freeForDates != null && c.freeForDates <= 0) return false;
        if (!c.priceOnRequest && !c.dayCents) return false; // $0 accessories are not for hire on their own
        have[c.slug] = true;
        return true;
      }).slice(0, 5);
      if (!pool.length) { recHTML = ""; $recs.innerHTML = ""; return; }
      pool.forEach(function (c) { recPool[c.slug] = c; });
      recHTML = '<section class="rs-q__recs" aria-labelledby="recs"><div class="rs-q__recshead"><h2 id="recs">You might also need</h2>' + (RS.dates() ? "<span>Available for your dates</span>" : "") + "</div>" +
        '<div class="rs-q__recrow">' + pool.map(function (c) { return RS.cardHTML(c); }).join("") + "</div></section>";
      $recs.innerHTML = recHTML;
    }).catch(function () { $recs.innerHTML = ""; });
  }

  // ---------- Events ----------
  document.addEventListener("click", function (e) {
    var q = e.target.closest("[data-qty]");
    if (q) {
      var slug = q.getAttribute("data-slug");
      var line = RS.lines().filter(function (l) { return l.slug === slug; })[0];
      if (line) RS.setQty(slug, (line.qty || 1) + +q.getAttribute("data-qty"));
      return;
    }
    var add = e.target.closest("[data-add]");
    if (add && $recs && $recs.contains(add)) {
      var c = recPool[add.getAttribute("data-add")];
      if (c) { RS.toggle(c); loadRecs(); }
      return;
    }
    if (e.target.closest && e.target.closest("[data-continue]")) { goStep(2); return; }
    if (e.target.id === "rs-code-remove") { code = ""; codeErr = ""; write("rs_code_v2", ""); requote(); return; }
    var s = e.target.closest("[data-step]");
    if (s) { e.preventDefault(); goStep(+s.getAttribute("data-step")); }
  });

  document.addEventListener("input", function (e) {
    if (e.target.id === "rs-code-input") { codeDraft = e.target.value; return; }
    var f = e.target.form;
    if (!f || f.id !== "rs-q-form") return;
    var n = e.target.name;
    if (n === "terms") form.terms = e.target.checked;
    else if (n) form[n] = e.target.value;
    write("rs_form_v2", form);
    clearFixedError(e.target);
  });
  document.addEventListener("change", function (e) {
    if (e.target.name === "terms") {
      form.terms = e.target.checked;
      write("rs_form_v2", form);
      clearFixedError(e.target);
    }
  });

  // Once a field with an error is fixed, drop its message right away (no re-render, so focus stays put).
  function clearFixedError(el) {
    var n = el.name;
    if (!n || !formErrors[n] || validate()[n]) return;
    delete formErrors[n];
    var holder = n === "terms" ? el.closest("label") : el.parentNode;
    var msg = n === "terms" ? holder && holder.nextElementSibling : holder && holder.querySelector(".rs-q__ferr");
    if (msg && msg.classList && msg.classList.contains("rs-q__ferr")) {
      // The terms message sits above the Book now button: hide it but keep its space, so the button stays put under the cursor.
      if (n === "terms") msg.style.visibility = "hidden"; else msg.remove();
    }
    el.removeAttribute("aria-invalid");
  }

  document.addEventListener("submit", function (e) {
    if (e.target.id === "rs-code-form") {
      e.preventDefault();
      var c = codeDraft.trim().toUpperCase().replace(/\s+/g, "");
      if (!c) return;
      code = c; codeDraft = ""; codeErr = ""; write("rs_code_v2", code);
      lastSig = JSON.stringify(payload()); requote();
      return;
    }
    if (e.target.id !== "rs-q-form") return;
    e.preventDefault();
    send();
  });

  function goStep(n) {
    step = n;
    history.replaceState(null, "", n === 2 ? "#details" : location.pathname + location.search);
    formErrors = {};
    render();
    loadRecs();
    window.scrollTo(0, 0);
    if (n === 2) { var first = $left.querySelector("input[name=name]"); if (first && !form.name) first.focus(); }
  }

  // ---------- Send ----------
  function orderKey(body) {
    // Same booking, same key: a retry or double click never makes a second job.
    var sig = JSON.stringify(body);
    var saved = read("rs_order_key_v2", null);
    if (saved && saved.sig === sig) return saved.key;
    var bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    var key = "web-" + Array.prototype.map.call(bytes, function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
    write("rs_order_key_v2", { sig: sig, key: key });
    return key;
  }

  // The visit this page belongs to (js/visit.js). Sent with the booking, never part of the order key.
  function visitFields() {
    try {
      var v = window.RSVisit.get();
      return {
        page: typeof v.page === "string" ? v.page : "unknown",
        landing_page: typeof v.landing_page === "string" ? v.landing_page : "unknown",
        came_from: typeof v.came_from === "string" ? v.came_from : "unknown",
      };
    } catch (e) {
      return { page: "unknown", landing_page: "unknown", came_from: "unknown" };
    }
  }

  function validate() {
    var errs = {};
    if (!form.name.trim()) errs.name = "Enter your name.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) errs.email = "Enter a valid email address.";
    if (form.phone.replace(/\D/g, "").length < 7) errs.phone = "Enter a phone number.";
    if (!form.terms) errs.terms = "Please agree to the rental terms.";
    return errs;
  }

  function send() {
    if (sending) return;
    formErrors = validate();
    if (Object.keys(formErrors).length) { render(); focusError(); return; }
    var notes = form.notes.trim();
    var body = payload();
    body.customer = { name: form.name.trim(), email: form.email.trim(), phone: form.phone.trim(), company: form.company.trim(), notes: notes };
    body.key = orderKey(body);
    body.visit = visitFields();
    sending = true; render();
    post("/api/rentals/booking/order", body).then(function (data) {
      sending = false;
      if (data && data.ok && data.booked) {
        write("rs_order_key_v2", null);
        write("rs_code_v2", ""); code = "";
        lastIns = answer && answer.insurance;
        showSuccess(data);
        RS.clearQuote();
        return;
      }
      if (data && data.ok && data.booked === false) {
        formErrors = { form: data.message || "Some of this gear isn't available any more." };
        if (data.quote) answer = data.quote;
      } else if (findShortNotice(data)) {
        // Refused at the last step (for example the date was fine before 3 pm and it is later now). Nothing was reserved.
        shortNotice = findShortNotice(data);
        answer = null; formErrors = {};
        write("rs_order_key_v2", null);
      } else {
        formErrors = {};
        ((data && data.errors) || [{ field: "form", message: "Something went wrong. Please try again." }]).forEach(function (er) {
          if (er.field === "code") { codeErr = er.message; code = ""; write("rs_code_v2", ""); lastSig = JSON.stringify(payload()); requote(); return; }
          var k = ["name", "email", "phone", "terms"].indexOf(er.field) >= 0 ? er.field : "form";
          formErrors[k] = (formErrors[k] ? formErrors[k] + " " : "") + er.message;
        });
      }
      render(); focusError();
    }).catch(function (e) {
      sending = false;
      formErrors = { form: "We couldn't complete your booking (" + e.message + "). Please try again." };
      render();
    });
  }

  function focusError() {
    var el = $left.querySelector('[aria-invalid="true"]') || $left.querySelector(".rs-q__err");
    if (el && el.focus) { if (!el.hasAttribute("tabindex") && el.tagName === "DIV") el.setAttribute("tabindex", "-1"); el.focus(); }
  }

  // ---------- Success (board 10: "You're booked") ----------
  function confetti() {
    var colors = ["#0094c6", "#5cc4ea", "#9fdcf2", "#0077a0", "#ffffff"];
    var out = "";
    for (var i = 0; i < 70; i++) {
      var w = [6, 7, 8, 10][i % 4], h = [4, 10, 12, 14][(i * 7) % 4];
      out += '<span class="rs-cf" style="left:' + (Math.random() * 100).toFixed(1) + "%;width:" + w + "px;height:" + h + "px;background:" + colors[i % 5] +
        ";border-radius:" + (i % 9 === 0 ? "50%" : "1px") + ";animation-delay:" + (Math.random() * 0.6).toFixed(2) + "s;animation-duration:" + (1.9 + Math.random()).toFixed(2) +
        "s;--dx:" + Math.round(Math.random() * 150 - 75) + "px;--r:" + Math.round(Math.random() * 360) + 'deg"></span>';
    }
    return out;
  }

  function showSuccess(r) {
    var pickupDay = r.pickup ? r.pickup.slice(0, 10) : "";
    var returnDay = r.return ? r.return.slice(0, 10) : "";
    var count = (r.items || []).reduce(function (s, i) { return s + (i.qty || 1); }, 0);
    var weekday = pickupDay ? new Date(pickupDay + "T12:00:00").toLocaleDateString("en-CA", { weekday: "long" }) : "";
    $ok.innerHTML =
      '<div class="rs-ok" role="dialog" aria-modal="true" aria-labelledby="rs-ok-title">' +
      '<div class="rs-ok__bg"></div><div class="rs-ok__cf" aria-hidden="true">' + confetti() + "</div>" +
      '<div class="rs-ok__card rs-pop">' +
      '<div class="rs-ok__head"><div class="rs-ok__ring rs-ring rs-glow"><svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#090a0c" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path class="rs-tick" d="m5 12.5 4.5 4.5L19 7.5"/></svg></div>' +
      '<h2 id="rs-ok-title">You\'re booked. Your gear is reserved.</h2>' +
      "<p>Nobody else can book " + (count === 1 ? "this item" : "these " + count + " items") + " for " + RS.fmtDate(pickupDay) + " to " + RS.fmtDate(returnDay) + ". We've emailed a copy to " + '<span class="ph-no-capture">' + RS.esc(r.email) + "</span>.</p></div>" +
      '<div class="rs-ok__facts rs-up" style="animation-delay:.35s"><div><span>Booking</span><b>' + RS.esc(r.reference) + "</b></div><div><span>Pickup · after 1 pm</span><b>" + RS.fmtDate(pickupDay) + "</b></div><div><span>Total</span><b>" + RS.esc(r.total && r.total.display) + "</b></div></div>" +
      '<ol class="rs-ok__steps rs-up" style="animation-delay:.5s">' +
      "<li><span>1</span><span><b>Check your email</b>Your invoice and rental contract arrive in a minute.</span></li>" +
      "<li><span>2</span><span><b>Sign and pay online</b>Or pay at the counter when you pick up.</span></li>" +
      "<li><span>3</span><span><b>Pick up after 1 pm on " + RS.esc(weekday) + "</b>Unit 245, 1868 Glen Drive. Bring government ID.</span></li></ol>" +
      insuranceNotice(lastIns) +
      '<div class="rs-ok__btns rs-up" style="animation-delay:.65s"><a href="' + icsHref(r) + '" download="rainscope-pickup.ics" class="rs-btn rs-btn--ghost">Add pickup to calendar</a><a href="/rentals/" class="rs-btn">Back to rentals</a></div>' +
      "</div></div>";
    var link = $ok.querySelector(".rs-btn:last-child");
    if (link) link.focus();
  }

  function icsHref(r) {
    var d = (r.pickup || "").slice(0, 10).replace(/-/g, "");
    var ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Rainscope//Rentals//EN", "BEGIN:VEVENT",
      "UID:" + (r.reference || "booking") + "@rainscope.ca", "DTSTAMP:" + new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z",
      "DTSTART;TZID=America/Vancouver:" + d + "T130000", "DTEND;TZID=America/Vancouver:" + d + "T140000",
      "SUMMARY:Pick up Rainscope rental " + (r.reference || ""), "LOCATION:Unit 245\\, 1868 Glen Drive\\, Vancouver BC",
      "DESCRIPTION:Bring government ID.", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
    return "data:text/calendar;charset=utf-8," + encodeURIComponent(ics);
  }

  // ---------- Start ----------
  var lastSig = "";
  RS.on(function () {
    var sig = JSON.stringify(payload());
    if (sig !== lastSig) { lastSig = sig; requote(); }
    else render();
  });
  lastSig = JSON.stringify(payload());
  // A signed-in client's email is filled in for them (the account answer has no name or phone).
  fetch("/api/account/me", { headers: { Accept: "application/json" }, credentials: "same-origin" })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (j) {
      if (j && j.signedIn && j.email && !form.email) { form.email = j.email; write("rs_form_v2", form); if (step === 2) render(); }
    }).catch(function () { /* not signed in */ });
  // The earliest online pickup moved (at 3 pm) or arrived late: ask the app again, so a date that is now too soon gets the notice.
  document.addEventListener("rs:earliest", function () { requote(); });
  RS.loadClosed(60000);
  RS.renderBar();
  render();
  requote();
  loadRecs();
})();
