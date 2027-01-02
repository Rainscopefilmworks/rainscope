// Two-step enquiry forms (Filmworks project, Live event). Loads before js/main.js, which still
// validates, sends and shows the success message. Without this script the form is one page
// that posts to /api/contact as before. This file builds the steps markers and the Next and
// Back buttons, moves between the steps, and stops an Enter key on step 1 from sending.
(function () {
  "use strict";

  var FORM_IDS = ["project-planner-form", "live-consultation-form"];
  // A second Next or Enter this soon after a step change must not run into Send.
  var STEP_GAP_MS = 400;
  var reduceMotion = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  // The fixed site header, measured at run time.
  function headerBottom() {
    var header = document.querySelector("header.site-header");
    return header ? header.getBoundingClientRect().bottom : 0;
  }

  // Keeps an element in view: its top must sit below the header, and its bottom must be on screen when it fits.
  // If it is taller than the space under the header, the top wins.
  function keepInView(el) {
    var rect = el.getBoundingClientRect();
    var topLimit = headerBottom() + 16;
    var bottomLimit = window.innerHeight - 16;
    var delta = 0;
    if (rect.top < topLimit) {
      delta = rect.top - topLimit;
    } else if (rect.bottom > bottomLimit) {
      delta = Math.min(rect.bottom - bottomLimit, rect.top - topLimit);
    }
    if (delta === 0) return;
    window.scrollTo({ top: window.scrollY + delta, behavior: reduceMotion ? "auto" : "smooth" });
  }

  // Checks each field of one step the way main.js does, marks it, and returns the first invalid field.
  function checkStep(step) {
    var first = null;
    step.querySelectorAll("input, select, textarea").forEach(function (field) {
      var ok = field.checkValidity();
      field.classList.toggle("user-invalid-fallback", !ok);
      field.classList.toggle("user-valid-fallback", ok);
      if (ok) {
        field.removeAttribute("aria-invalid");
      } else {
        field.setAttribute("aria-invalid", "true");
        if (!first) first = field;
      }
    });
    return first;
  }

  function setup(form) {
    var steps = Array.prototype.slice.call(form.querySelectorAll("[data-step]"));
    if (steps.length !== 2) return;

    var actions = form.querySelector(".rd-enquiry-actions");
    var send = form.querySelector("[data-enquiry-send]");
    if (!actions || !send) return;

    // Everything is built before anything is hidden, so a failure leaves the one-page form as it was.
    var next = document.createElement("button");
    next.type = "submit";
    next.className = "btn btn-primary";
    next.textContent = "Next";
    next.setAttribute("data-enquiry-next", "");

    var back = document.createElement("button");
    back.type = "button";
    back.className = "btn btn-secondary";
    back.textContent = "Back";
    back.setAttribute("data-enquiry-back", "");

    var progress = document.createElement("p");
    progress.className = "rd-enquiry-progress";

    var list = document.createElement("ol");
    list.className = "rd-enquiry-steps";
    var items = steps.map(function (step, i) {
      var li = document.createElement("li");
      li.className = "rd-enquiry-step";
      var dot = document.createElement("span");
      dot.className = "rd-enquiry-step__dot";
      dot.setAttribute("aria-hidden", "true");
      dot.textContent = String(i + 1);
      var text = document.createElement("span");
      text.textContent = step.getAttribute("data-step-label") || "";
      li.appendChild(dot);
      li.appendChild(text);
      list.appendChild(li);
      return li;
    });

    // Each step heading reads "Step 1 of 2: Your project" for screen readers.
    var titles = steps.map(function (step, i) {
      var title = step.querySelector(".rd-step-title");
      if (title) {
        var prefix = document.createElement("span");
        prefix.className = "rd-sr-only";
        prefix.textContent = "Step " + (i + 1) + " of " + steps.length + ": ";
        title.insertBefore(prefix, title.firstChild);
      }
      return title;
    });

    var head = document.createElement("div");
    head.className = "rd-enquiry-head";
    head.appendChild(progress);
    head.appendChild(list);
    form.insertBefore(head, steps[0]);

    form.noValidate = true;
    // Marks the stepped form. Its errors come from user-invalid-fallback only (see css/redesign.css).
    form.classList.add("rd-enquiry--js");

    // Clears an error once the field is valid. It never marks a new error while the visitor types.
    var clearWhenValid = function (event) {
      var field = event.target;
      if (!field || !field.classList || !field.classList.contains("user-invalid-fallback")) return;
      if (!field.checkValidity()) return;
      field.classList.remove("user-invalid-fallback");
      field.classList.add("user-valid-fallback");
      field.removeAttribute("aria-invalid");
    };
    form.addEventListener("input", clearWhenValid);
    form.addEventListener("change", clearWhenValid);

    var current = -1;
    var lastChange = -Infinity;
    var recentChange = function () { return Date.now() - lastChange < STEP_GAP_MS; };

    // Only the current step's buttons are in the form: Next on step 1; Back and Send on step 2.
    var showStep = function (index) {
      current = index;
      steps.forEach(function (step, i) { step.hidden = i !== index; });
      items.forEach(function (li, i) {
        li.classList.toggle("is-current", i === index);
        li.classList.toggle("is-done", i < index);
        if (i === index) li.setAttribute("aria-current", "step");
        else li.removeAttribute("aria-current");
      });
      items.forEach(function (li, i) {
        li.querySelector(".rd-enquiry-step__dot").textContent = i < index ? "\u2713" : String(i + 1);
      });
      progress.textContent = "Step " + (index + 1) + " of " + steps.length;
      if (index === 0) {
        actions.replaceChildren(next);
      } else {
        actions.replaceChildren(back, send);
      }
    };

    // A step change from a button: move focus to the step's heading and keep it in view.
    var changeStep = function (index) {
      lastChange = Date.now();
      showStep(index);
      var title = titles[index];
      if (title) title.focus({ preventScroll: true });
      keepInView(head);
    };

    // An invalid field is shown with its label: scroll to its .form-group.
    var focusField = function (field) {
      field.focus({ preventScroll: true });
      keepInView(field.closest(".form-group") || field);
    };

    form.addEventListener("submit", function (event) {
      // Step 1: Enter or Next moves on. It never sends.
      if (current === 0) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (recentChange()) return;
        var invalid = checkStep(steps[0]);
        if (invalid) {
          focusField(invalid);
          return;
        }
        changeStep(1);
        return;
      }

      // Step 2: a submit right after a step change is the second click of a double click on Next.
      if (recentChange()) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      // If step 1 has become invalid (after Back), show that error on step 1 and stop here.
      var firstBad = checkStep(steps[0]);
      if (firstBad) {
        event.preventDefault();
        event.stopImmediatePropagation();
        changeStep(0);
        focusField(firstBad);
      }
      // Otherwise step 2 is checked and sent by main.js.
    }, false);

    back.addEventListener("click", function () {
      changeStep(0);
    });

    // First render: no focus and no scroll, the visitor has not moved yet.
    showStep(0);
  }

  FORM_IDS.forEach(function (id) {
    var form = document.getElementById(id);
    if (!form) return;
    try {
      setup(form);
    } catch (error) {
      // The form still works as one page: the browser posts it and main.js checks it.
    }
  });
})();
