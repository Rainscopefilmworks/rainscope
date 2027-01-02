// Rentals header: Log in with an emailed 6-digit code, right on the website.
// Talks to this site's /api/account/* (a Pages Function that calls the app). The app sets the
// session cookie for rainscope.ca, so "My bookings" opens the account page already logged in.
(function () {
  var root = document.querySelector("[data-acct]");
  var modal = document.querySelector("[data-login-modal]");
  if (!root || !modal) return;
  var btn = root.querySelector("[data-acct-btn]");
  var label = root.querySelector("[data-acct-label]");
  var who = root.querySelector("[data-acct-who]");
  var menu = root.querySelector("[data-acct-menu]");
  var stepEmail = modal.querySelector("[data-login-email]");
  var stepCode = modal.querySelector("[data-login-code]");
  var emailIn = stepEmail.querySelector("input");
  var codeIn = stepCode.querySelector("input");
  var state = { ready: false, off: false, signedIn: false, email: "", accountUrl: "" };
  var busy = false;

  // Where "My bookings" goes if the app doesn't say (it normally does).
  var h = location.hostname;
  state.accountUrl = h === "rainscope.ca" || h === "www.rainscope.ca" ? "https://app.rainscope.ca/account" : "https://staging-app.rainscope.ca/account";

  function call(method, action, body) {
    return fetch("/api/account/" + action, {
      method: method, credentials: "same-origin",
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) { j._status = r.status; return j; });
    });
  }
  function errText(j) {
    if (j.error) return j.error;
    if (j.errors && j.errors[0]) return j.errors[0].message;
    return "Something went wrong. Try again.";
  }

  function render() {
    if (state.signedIn) {
      label.textContent = "Account";
      btn.setAttribute("data-in", "");
      // The spoken name comes from a hidden span, not aria-label, so the email stays out of PostHog's
      // click capture (ph-no-capture). The visible label is hidden from screen readers so the name isn't doubled.
      who.textContent = "Account: logged in as " + state.email;
      label.setAttribute("aria-hidden", "true");
      root.querySelector("[data-acct-email]").textContent = state.email;
    } else {
      label.textContent = "Log in";
      btn.removeAttribute("data-in");
      who.textContent = "";
      label.removeAttribute("aria-hidden");
      menu.hidden = true;
    }
    root.querySelectorAll("[data-acct-link]").forEach(function (a) {
      var sub = a.getAttribute("data-acct-link");
      a.href = state.accountUrl + (sub ? "/" + sub : "");
    });
  }
  function apply(j) {
    state.signedIn = !!j.signedIn;
    state.email = j.email || "";
    if (j.accountUrl) state.accountUrl = j.accountUrl;
    render();
  }

  call("GET", "me").then(function (j) {
    state.ready = true;
    if (j._status === 503 || j._status === 404 || j.off) { state.off = true; return render(); }
    if (j.ok) apply(j);
  }).catch(function () { state.ready = true; });

  function show(step) {
    stepEmail.hidden = step !== "email";
    stepCode.hidden = step !== "code";
    modal.querySelectorAll("[data-login-err],[data-login-note]").forEach(function (e) { e.hidden = true; });
    (step === "email" ? emailIn : codeIn).focus();
  }
  function setErr(form, text) { var e = form.querySelector("[data-login-err]"); e.textContent = text; e.hidden = !text; }
  function setBusy(form, on, text) {
    busy = on;
    var b = form.querySelector(".rs-modal__go");
    if (!b.dataset.label) b.dataset.label = b.textContent;
    b.disabled = on;
    b.textContent = on ? text : b.dataset.label;
  }

  btn.addEventListener("click", function (e) {
    e.stopPropagation();
    if (state.signedIn) { menu.hidden = !menu.hidden; return; }
    // The website can't reach the login service here: use the account page instead.
    if (state.off) { location.href = state.accountUrl; return; }
    codeIn.value = "";
    show("email");
    modal.showModal();
    emailIn.focus();
  });
  document.addEventListener("click", function (e) { if (!root.contains(e.target)) menu.hidden = true; });
  // Hover opens the menu on a mouse; a tap toggles it on a phone.
  var hideTimer;
  root.addEventListener("mouseenter", function (e) { if (e.pointerType === "touch" || !state.signedIn) return; clearTimeout(hideTimer); menu.hidden = false; });
  root.addEventListener("mouseleave", function () { if (!state.signedIn) return; hideTimer = setTimeout(function () { menu.hidden = true; }, 200); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") menu.hidden = true; });
  modal.addEventListener("click", function (e) { if (e.target === modal) modal.close(); });

  function sendCode(again) {
    var form = again ? stepCode : stepEmail;
    setErr(form, ""); setBusy(form, true, "Sending…");
    return call("POST", "code", { email: emailIn.value.trim() }).then(function (j) {
      setBusy(form, false);
      if (!j.ok) return setErr(form, errText(j));
      modal.querySelector("[data-login-to]").textContent = emailIn.value.trim();
      codeIn.value = "";
      show("code");
      if (again) { var n = stepCode.querySelector("[data-login-note]"); n.textContent = "We sent a new code. Use the newest email."; n.hidden = false; }
    }).catch(function () { setBusy(form, false); setErr(form, "We couldn't reach the login service. Try again."); });
  }
  stepEmail.addEventListener("submit", function (e) { e.preventDefault(); if (!busy) sendCode(false); });
  stepCode.querySelector("[data-login-resend]").addEventListener("click", function () { if (!busy) sendCode(true); });
  stepCode.querySelector("[data-login-back]").addEventListener("click", function () { show("email"); });

  function verify() {
    if (busy || codeIn.value.length !== 6) return;
    setErr(stepCode, ""); setBusy(stepCode, true, "Logging in…");
    call("POST", "verify", { email: emailIn.value.trim(), code: codeIn.value }).then(function (j) {
      setBusy(stepCode, false);
      if (!j.ok) { setErr(stepCode, errText(j)); codeIn.select(); return; }
      apply(j);
      modal.close();
    }).catch(function () { setBusy(stepCode, false); setErr(stepCode, "We couldn't reach the login service. Try again."); });
  }
  stepCode.addEventListener("submit", function (e) { e.preventDefault(); verify(); });
  codeIn.addEventListener("input", function () {
    codeIn.value = codeIn.value.replace(/\D/g, "").slice(0, 6);
    setErr(stepCode, "");
    if (codeIn.value.length === 6) verify();
  });

  root.querySelector("[data-acct-logout]").addEventListener("click", function () {
    call("POST", "logout", {}).then(function (j) { if (j.ok) apply(j); else apply({ signedIn: false }); });
  });
})();
