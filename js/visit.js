/* Where this visit started. Kept in localStorage for 30 minutes after the last page view, so an
   enquiry or booking can say which page the visitor first opened and which site brought them.
   Only two short values are ever stored: the first page's path (never its query or hash) and a
   short source label. Both use the same rules as functions/api/contact.js; anything else is "unknown".
   Nothing here may throw. Loaded with defer on every page; it does not depend on PostHog. */
(function () {
  "use strict";

  var KEY = "rs_visit_v1";
  var MAX_AGE = 30 * 60 * 1000;
  var UNKNOWN = { landing_page: "unknown", came_from: "unknown" };
  var CAME_RE = /^[A-Za-z0-9.\- \/]{1,60}$/;
  var CONTROL_RE = /[\x00-\x1f\x7f]/;

  // Kept in memory for this page, so a form filled in slowly still sends the visit it started with.
  var visit = UNKNOWN;

  function cleanLanding(v) {
    return typeof v === "string" && v.charAt(0) === "/" && v.length <= 150 && v.indexOf("?") < 0 && v.indexOf("#") < 0 && !CONTROL_RE.test(v) ? v : "unknown";
  }

  function cleanCame(v) {
    return typeof v === "string" && CAME_RE.test(v) && v.trim() !== "" ? v : "unknown";
  }

  function cameFromHere() {
    var params = new URLSearchParams(window.location.search || "");
    var source = (params.get("utm_source") || "").trim();
    var medium = (params.get("utm_medium") || "").trim();
    if (source) return medium ? source + " / " + medium : source;

    var ref = document.referrer || "";
    if (!ref) return "direct";
    try {
      var host = new URL(ref).hostname.toLowerCase();
      var here = String(window.location.hostname || "").toLowerCase();
      if (host === "rainscope.ca" || host === "www.rainscope.ca" || (here && host === here)) return "unknown";
      return host.indexOf("www.") === 0 ? host.slice(4) : host;
    } catch (e) {
      return "unknown";
    }
  }

  function isLive(rec, now) {
    return !!rec && typeof rec === "object" && !Array.isArray(rec) &&
      typeof rec.landing_page === "string" && typeof rec.came_from === "string" &&
      typeof rec.seen === "number" && isFinite(rec.seen) && now - rec.seen >= 0 && now - rec.seen <= MAX_AGE;
  }

  // Returns the visit for this page load. Any storage failure gives UNKNOWN.
  function begin() {
    var now = Date.now();
    var raw;
    try {
      raw = window.localStorage.getItem(KEY);
    } catch (e) {
      return UNKNOWN;
    }
    var rec = null;
    try {
      rec = raw ? JSON.parse(raw) : null;
    } catch (e) {
      rec = null;
    }

    var record;
    if (isLive(rec, now)) {
      // A stored record can be edited or corrupt, so its values get the same checks as new ones.
      record = { landing_page: cleanLanding(rec.landing_page), came_from: cleanCame(rec.came_from), seen: now };
    } else {
      record = { landing_page: cleanLanding(window.location.pathname), came_from: cleanCame(cameFromHere()), seen: now };
    }

    try {
      window.localStorage.setItem(KEY, JSON.stringify(record));
      var back = JSON.parse(window.localStorage.getItem(KEY));
      if (!back || back.landing_page !== record.landing_page || back.came_from !== record.came_from || back.seen !== record.seen) {
        return UNKNOWN;
      }
    } catch (e) {
      return UNKNOWN;
    }
    return { landing_page: record.landing_page, came_from: record.came_from };
  }

  function refresh() {
    try {
      visit = begin();
    } catch (e) {
      visit = UNKNOWN;
    }
  }

  refresh();
  try {
    window.addEventListener("pageshow", function (event) {
      if (event && event.persisted) refresh(); // back button from the cache: start the visit again if it has lapsed
    });
  } catch (e) { /* no event support: the visit from the load stays */ }

  window.RSVisit = {
    get: function () {
      var page = "unknown";
      try {
        page = window.location.pathname || "unknown";
      } catch (e) { /* keep unknown */ }
      return { page: page, landing_page: visit.landing_page, came_from: visit.came_from };
    },
  };
})();
