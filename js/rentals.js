(function () {
  "use strict";

  // The gear list is rendered into the page at build time from _data/rentalCatalog.json.
  // This script filters it, keeps the quote cart and sends the request to /api/contact.
  const CART_KEY = "rs_cart";
  const utils = {
    escapeHTML: function (str) {
      if (typeof str !== "string") return "";
      const div = document.createElement("div");
      div.textContent = str;
      return div.innerHTML;
    },
    safeParseJSON: function (str, fallback) {
      try {
        const parsed = JSON.parse(str);
        if (!Array.isArray(parsed)) return fallback || [];
        return parsed.filter(function (item) {
          return item && typeof item === "object" && typeof item.variationId === "string" && typeof item.name === "string";
        });
      } catch (e) {
        return fallback || [];
      }
    },
    money: function (n) {
      return n.toLocaleString("en-CA", { style: "currency", currency: "CAD" });
    },
    priceNum: function (pm) {
      return pm && typeof pm.amount === "number" ? pm.amount / 100 : 0;
    }
  };
  const MS = 86400000;
  const GST_RATE = 0.05;
  const SERVICE_FEE_RATE = 0.03;

  let activeCat = "all";

  function toISO(d) {
    return d.toISOString().slice(0, 10);
  }

  function parseDate(v) {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  function isWeekend(dateStr) {
    if (!dateStr) return false;
    const d = new Date(dateStr + "T00:00:00");
    if (Number.isNaN(d.getTime())) return false;
    const day = d.getDay();
    return day === 0 || day === 6;
  }

  function showWeekendModal() {
    const modal = document.getElementById("weekend-modal");
    if (modal && typeof modal.showModal === "function") {
      modal.showModal();
    } else {
      alert(
        "We're unable to accommodate rental pickups or dropoffs on Saturdays or Sundays. " +
          "If you have an urgent need for a rental, please contact us at rentals@rainscope.ca."
      );
    }
  }

  // Days between pickup and dropoff, excluding both endpoints.
  function dayDiff(a, b) {
    const da = new Date(a.getFullYear(), a.getMonth(), a.getDate());
    const db = new Date(b.getFullYear(), b.getMonth(), b.getDate());
    const daysBetween = Math.round((db - da) / MS);
    return Math.max(0, daysBetween - 1);
  }

  // 4-day weekly billing cap:
  // 1-4 => 1-4, 5-7 => 4, and +4 per full additional week.
  function billableDays(actualDays) {
    if (!actualDays) return 0;
    const weeks = Math.floor(actualDays / 7);
    const rem = actualDays % 7;
    return weeks * 4 + Math.min(4, rem);
  }

  function ensureToast() {
    let toast = document.getElementById("rs-toast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "rs-toast";
      toast.hidden = true;
      document.body.appendChild(toast);
    }
    return toast;
  }

  function showToast(msg) {
    const toast = ensureToast();
    toast.textContent = msg || "Added to quote";
    toast.hidden = false;
    requestAnimationFrame(function () {
      toast.classList.add("show");
    });
    setTimeout(function () {
      toast.classList.remove("show");
      setTimeout(function () {
        toast.hidden = true;
      }, 200);
    }, 1200);
  }

  function init() {
    const $grid = document.getElementById("gear-catalog");
    if (!$grid) return;

    const $cats = document.getElementById("rs-cats-list");
    const $search = document.getElementById("rs-search");

    // Deep link from the gear blog: /rentals/?q=<item name> pre-fills the search.
    try {
      const deepLinkQuery = new URLSearchParams(window.location.search).get("q");
      if ($search && deepLinkQuery) $search.value = deepLinkQuery.slice(0, 120);
    } catch (e) {
      /* ignore malformed query strings */
    }

    const $cartItems = document.getElementById("cart-items-list");
    const $cartBadge = document.getElementById("cart-badge");
    const $cartPanelCount = document.getElementById("cart-panel-count");
    const $cartToggleDayRate = document.getElementById("cart-toggle-day-rate");
    const $cartSummary = document.getElementById("cart-summary");
    const $cartTotalRate = document.getElementById("cart-total-rate");

    const $days = document.getElementById("rs-days");
    const $subDay = document.getElementById("rs-subday");
    const $subtotal = document.getElementById("rs-subtotal");
    const $gst = document.getElementById("rs-gst");
    const $serviceFee = document.getElementById("rs-service-fee");
    const $total = document.getElementById("rs-total");

    const $form = document.getElementById("quote-submission-form");
    const $status = document.getElementById("rs-status");
    const $submit = $form ? $form.querySelector('[type="submit"]') : null;

    const cart = utils.safeParseJSON(localStorage.getItem(CART_KEY) || "[]");
    let submitting = false;
    let cartShell = null;

    if (window.CommerceCartShell) {
      cartShell = window.CommerceCartShell.init({
        dialogId: "cart-modal",
        toggleId: "cart-toggle"
      });
    }

    function setSubmitting(active) {
      submitting = active;
      if ($submit) $submit.disabled = active;
    }

    function saveCart() {
      localStorage.setItem(CART_KEY, JSON.stringify(cart));
    }

    function getDays() {
      const startInput = document.getElementById("rental-start");
      const endInput = document.getElementById("rental-end");
      const s = parseDate(startInput ? startInput.value : "");
      const e = parseDate(endInput ? endInput.value : "");
      if (!s || !e) return 0;
      return dayDiff(s, e);
    }

    function updateBadges() {
      const units = cart.reduce(function (n, l) {
        return n + Math.max(1, parseInt(l.qty || "1", 10));
      }, 0);

      const countText = String(units);

      if ($cartBadge) {
        if (units > 0) {
          $cartBadge.textContent = countText;
          $cartBadge.hidden = false;
        } else {
          $cartBadge.hidden = true;
        }
      }

      if ($cartPanelCount) {
        if (units > 0) {
          $cartPanelCount.textContent = countText;
          $cartPanelCount.hidden = false;
        } else {
          $cartPanelCount.hidden = true;
        }
      }
    }

    function computeTotals() {
      const daysActual = getDays();
      const daysBill = billableDays(daysActual);

      const perDay = cart.reduce(function (sum, l) {
        return (
          sum +
          utils.priceNum(l.priceMoney) * Math.max(1, parseInt(l.qty || "1", 10))
        );
      }, 0);

      const subtotal = perDay * daysBill;
      const gstAmount = Math.round(subtotal * GST_RATE);
      const serviceFeeAmount = Math.round(subtotal * SERVICE_FEE_RATE);
      const totalAmount = subtotal + gstAmount + serviceFeeAmount;

      if ($days) {
        $days.textContent = daysActual >= 0 ? daysActual + " (billed " + daysBill + ")" : "—";
      }
      if ($subDay) $subDay.textContent = perDay ? utils.money(perDay) : "—";
      if ($subtotal) $subtotal.textContent = subtotal ? utils.money(subtotal) : "—";
      if ($gst) $gst.textContent = gstAmount > 0 ? utils.money(gstAmount) : "—";
      if ($serviceFee) {
        $serviceFee.textContent = serviceFeeAmount > 0 ? utils.money(serviceFeeAmount) : "—";
      }
      if ($total) $total.textContent = totalAmount ? utils.money(totalAmount) : "—";
      if ($cartTotalRate) $cartTotalRate.textContent = perDay ? utils.money(perDay) : "—";
      if ($cartToggleDayRate) {
        $cartToggleDayRate.textContent = perDay ? utils.money(perDay) + "/day" : "";
      }
    }

    function renderCart() {
      if (!$cartItems) return;

      if (!cart.length) {
        $cartItems.innerHTML = "<em>Your quote list is empty.</em>";
        if ($cartSummary) $cartSummary.style.display = "none";
        if ($form) $form.style.display = "none";
        updateBadges();
        computeTotals();
        return;
      }

      if ($cartSummary) $cartSummary.style.display = "";
      if ($form) $form.style.display = "flex";

      $cartItems.innerHTML = cart
        .map(function (line, i) {
          const itemName = utils.escapeHTML(line.name || "");
          const priceText = line.priceMoney
            ? utils.escapeHTML(utils.money(utils.priceNum(line.priceMoney)))
            : "—";
          const qtyText = utils.escapeHTML(String(line.qty || "1"));
          return (
            '<div class="commerce-cart-item">' +
            '  <div>' +
            '    <div class="commerce-cart-item-title">' +
            itemName +
            "</div>" +
            '    <div class="commerce-cart-item-meta">Price/day: ' +
            priceText +
            "</div>" +
            "  </div>" +
            '  <div class="commerce-cart-item-controls">' +
            '    <input type="number" min="1" data-i="' +
            i +
            '" value="' +
            qtyText +
            '">' +
            '    <button type="button" class="commerce-cart-item-remove" data-rm="' +
            i +
            '">&times;</button>' +
            "  </div>" +
            "</div>"
          );
        })
        .join("");

      Array.prototype.forEach.call(
        $cartItems.querySelectorAll("input[type=number]"),
        function (inp) {
          inp.addEventListener("change", function (e) {
            const idx = parseInt(e.target.getAttribute("data-i"), 10);
            if (Number.isNaN(idx) || !cart[idx]) return;
            cart[idx].qty = String(Math.max(1, parseInt(e.target.value || "1", 10)));
            saveCart();
            updateBadges();
            computeTotals();
          });
        }
      );

      Array.prototype.forEach.call($cartItems.querySelectorAll("[data-rm]"), function (btn) {
        btn.addEventListener("click", function () {
          const idx = parseInt(btn.getAttribute("data-rm"), 10);
          if (Number.isNaN(idx)) return;
          cart.splice(idx, 1);
          saveCart();
          renderCart();
        });
      });

      updateBadges();
      computeTotals();
    }

    function addToCart(variationId, name, priceMoney) {
      const line = cart.find(function (l) {
        return l.variationId === variationId;
      });
      if (line) {
        line.qty = String((parseInt(line.qty || "1", 10) || 1) + 1);
      } else {
        cart.push({ variationId: variationId, name: name, priceMoney: priceMoney, qty: "1" });
      }
      saveCart();
      renderCart();
      showToast("Added to quote");
    }

    const $cards = Array.prototype.slice.call($grid.querySelectorAll(".gear-card"));
    const $empty = document.getElementById("rs-empty");

    function renderGrid() {
      const query = ($search ? $search.value : "").toLowerCase().trim();
      let shown = 0;
      $cards.forEach(function (card) {
        const catOk = activeCat === "all" || card.getAttribute("data-cat") === activeCat;
        const textOk = !query || (card.getAttribute("data-name") || "").indexOf(query) >= 0;
        const show = catOk && textOk;
        card.hidden = !show;
        if (show) shown += 1;
      });
      if ($empty) $empty.hidden = shown > 0;
    }

    function bindGrid() {
      if ($cats) {
        Array.prototype.forEach.call($cats.querySelectorAll("[data-cat]"), function (btn) {
          btn.addEventListener("click", function () {
            activeCat = btn.getAttribute("data-cat") || "all";
            Array.prototype.forEach.call($cats.querySelectorAll(".filter-btn"), function (el) {
              el.classList.remove("active");
            });
            btn.classList.add("active");
            renderGrid();
          });
        });
      }

      Array.prototype.forEach.call($grid.querySelectorAll(".rs-variant"), function (sel) {
        sel.addEventListener("change", function () {
          const priceEl = sel.closest(".gear-card").querySelector(".gear-price");
          const opt = sel.options[sel.selectedIndex];
          const cents = opt ? parseInt(opt.getAttribute("data-cents"), 10) : NaN;
          if (priceEl) {
            priceEl.textContent = Number.isNaN(cents) ? "" : utils.money(cents / 100) + " / day";
          }
        });
      });

      Array.prototype.forEach.call($grid.querySelectorAll("[data-add]"), function (btn) {
        btn.addEventListener("click", function () {
          const card = btn.closest(".gear-card");
          if (!card) return;
          const sel = card.querySelector(".rs-variant");
          let varId, vName, cents;
          if (sel) {
            const opt = sel.options[sel.selectedIndex];
            varId = opt.value;
            vName = opt.getAttribute("data-vname") || "Default";
            cents = parseInt(opt.getAttribute("data-cents"), 10);
          } else {
            varId = btn.getAttribute("data-variation-id");
            vName = btn.getAttribute("data-vname") || "Default";
            cents = parseInt(btn.getAttribute("data-cents"), 10);
          }
          if (!varId) return;
          const itemName = card.getAttribute("data-title") || "Item";
          const price = Number.isNaN(cents) ? null : { amount: cents, currency: "CAD" };
          addToCart(varId, itemName + " \u2014 " + vName, price);
        });
      });
    }

    async function submitEstimate() {
      function setStatus(message) {
        if ($status) $status.textContent = message || "";
      }

      if (submitting) return;

      try {
        const firstEl = document.getElementById("rental-first");
        const lastEl = document.getElementById("rental-last");
        const emailEl = document.getElementById("rental-email");
        const phoneEl = document.getElementById("rental-phone");
        const startEl = document.getElementById("rental-start");
        const endEl = document.getElementById("rental-end");
        const noteEl = document.getElementById("rental-note");

        const given_name = firstEl ? firstEl.value.trim() : "";
        const family_name = lastEl ? lastEl.value.trim() : "";
        const email_address = emailEl ? emailEl.value.trim() : "";
        const phone_number = phoneEl && phoneEl.value.trim() ? phoneEl.value.trim() : undefined;
        let startStr = startEl ? (startEl.value || "").trim() : "";
        let endStr = endEl ? (endEl.value || "").trim() : "";
        const noteExtra = noteEl ? noteEl.value.trim() : "";

        if (!given_name || !email_address) {
          alert("First name and email are required.");
          return;
        }
        if (!cart.length) {
          alert("Add at least one item.");
          return;
        }
        if (!startStr || !endStr) {
          alert("Choose pickup and dropoff dates.");
          return;
        }
        if (startStr > endStr) {
          alert("Dropoff date must be on/after pickup date.");
          return;
        }
        if (isWeekend(startStr) || isWeekend(endStr)) {
          showWeekendModal();
          return;
        }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email_address)) {
          alert("Please enter a valid email address.");
          return;
        }
        if (given_name.length > 100 || family_name.length > 100) {
          alert("Name fields are too long.");
          return;
        }
        if (phone_number && phone_number.length > 20) {
          alert("Phone number is too long.");
          return;
        }
        if (noteExtra.length > 1000) {
          alert("Note is too long (max 1000 characters).");
          return;
        }

        startStr = startStr.slice(0, 10);
        endStr = endStr.slice(0, 10);

        const daysActual = getDays();
        const daysBill = billableDays(daysActual);
        if (daysBill <= 0) {
          alert("Invalid date range. Billed days must be greater than 0.");
          return;
        }

        const gearLines = cart.map(function (l) {
          const units = Math.max(1, parseInt(l.qty || "1", 10));
          const price = l.priceMoney ? " @ " + utils.money(utils.priceNum(l.priceMoney)) + "/day" : "";
          return units + " x " + l.name + price;
        });
        const perDay = cart.reduce(function (sum, l) {
          return sum + utils.priceNum(l.priceMoney) * Math.max(1, parseInt(l.qty || "1", 10));
        }, 0);
        const details =
          "Pickup " + startStr + ", dropoff " + endStr + " (" + daysActual + " day" +
          (daysActual !== 1 ? "s" : "") + " in between, billed " + daysBill + ")\n" +
          "Phone: " + (phone_number || "not given") + "\n\n" +
          "Gear:\n" + gearLines.join("\n") + "\n\n" +
          "Per-day total shown on the site: " + utils.money(perDay) +
          (noteExtra ? "\n\nNotes: " + noteExtra : "");

        setSubmitting(true);
        setStatus("Sending your request...");
        const res = await fetch("/api/contact", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            form_name: "rental_quote_request",
            name: (given_name + " " + family_name).trim(),
            email: email_address,
            phone: phone_number || "",
            pickup_date: startStr,
            dropoff_date: endStr,
            gear_and_notes: details,
            website: "",
            source: window.location.pathname
          })
        });
        let data = null;
        try { data = await res.json(); } catch (e) { /* not JSON */ }
        if (!res.ok || !data || !data.ok) {
          alert("We couldn't send your request. Please email rentals@rainscope.ca with your gear list and dates.");
          setStatus("");
          return;
        }

        setStatus("Request sent!");
        alert("Request sent. We'll reply by email. Thank you!");
        cart.length = 0;
        saveCart();
        renderCart();
        computeTotals();

        if (cartShell && typeof cartShell.closeIfMobile === "function") {
          cartShell.closeIfMobile();
        }
      } catch (err) {
        alert("We couldn't send your request. Please email rentals@rainscope.ca with your gear list and dates.");
        setStatus("");
      } finally {
        setSubmitting(false);
      }
    }

    function bindEvents() {
      bindGrid();
      if ($search) {
        $search.addEventListener("input", renderGrid);
      }

      const start = document.getElementById("rental-start");
      const end = document.getElementById("rental-end");

      function handleDateChange(e) {
        if (isWeekend(e.target.value)) {
          e.target.value = "";
          showWeekendModal();
        }
        computeTotals();
      }

      if (start) start.addEventListener("change", handleDateChange);
      if (end) end.addEventListener("change", handleDateChange);

      if ($form) {
        // Capture-phase handler to ensure rentals.js owns this form submit flow.
        $form.addEventListener(
          "submit",
          function (e) {
            e.preventDefault();
            e.stopImmediatePropagation();
            submitEstimate();
          },
          true
        );
      }
    }

    (function startApp() {
      function nextWeekday(d) {
        const result = new Date(d);
        while (result.getDay() === 0 || result.getDay() === 6) {
          result.setDate(result.getDate() + 1);
        }
        return result;
      }

      const today = nextWeekday(new Date());
      const tomorrow = nextWeekday(new Date(today.getTime() + MS));
      const startInput = document.getElementById("rental-start");
      const endInput = document.getElementById("rental-end");
      if (startInput && endInput && !startInput.value && !endInput.value) {
        startInput.value = toISO(today);
        endInput.value = toISO(tomorrow);
      }
      renderGrid();

      bindEvents();
      renderCart();
      computeTotals();
      ensureToast();
    })();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
