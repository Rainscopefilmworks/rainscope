(function () {
  const PROJECT_TYPE_LABELS = {
    narrative: "Narrative Film / Cinematic Collaboration",
    commercial: "High-End Commercial Campaign",
    corporate: "Corporate Production (Monthly Retainer)",
    corporate_video: "Corporate Video Project",
    brand_story: "Brand Story Video",
    music: "Music Video Production",
    other: "Specialized Cinematography / Other",
  };

  const LIVE_SCOPE_LABELS = {
    internal: "Intimate / Boardroom (up to 100 guests)",
    medium: "Mid-Size Corporate or Performance (100-500 guests)",
    large: "Large Venue or Festival (500+ guests)",
  };

  // The visit this page belongs to (js/visit.js). "unknown" if it is missing or fails.
  function visitFields() {
    try {
      const v = window.RSVisit.get();
      return {
        landing_page: typeof v.landing_page === "string" ? v.landing_page : "unknown",
        came_from: typeof v.came_from === "string" ? v.came_from : "unknown",
      };
    } catch (e) {
      return { landing_page: "unknown", came_from: "unknown" };
    }
  }

  function buildPayload(form) {
    const get = (name) => (form.elements[name] ? String(form.elements[name].value || "").trim() : "");
    const visit = visitFields();
    const payload = {
      name: get("name"),
      email: get("email"),
      website: get("website"), // honeypot, must stay empty
      source: window.location.pathname || "unknown",
      landing_page: visit.landing_page,
      came_from: visit.came_from,
    };

    if (form.id === "project-planner-form") {
      const type = get("type");
      payload.form_name = "filmworks_project_planner";
      payload.project_type = PROJECT_TYPE_LABELS[type] || type || "Video Production";
      payload.project_details = get("details");
    } else if (form.id === "live-consultation-form") {
      const scope = get("scope");
      payload.form_name = "live_event_inquiry";
      payload.event_date = get("event_date");
      payload.event_size = LIVE_SCOPE_LABELS[scope] || scope;
    }
    return payload;
  }

  // Resolves only when the server confirms delivery; throws otherwise.
  async function submitToGoogleForm(form) {
    const payload = buildPayload(form);
    let res;
    try {
      res = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    } catch (e) {
      throw new Error("Network error");
    }
    if (!res.ok) throw new Error("Send failed (" + res.status + ")");
    const body = await res.json().catch(() => ({}));
    if (!body.ok) throw new Error("Send failed");
    // Only for a real enquiry: the honeypot gets a fake success and must not count.
    if (!payload.website) trackSent(payload);
  }

  // One analytics event per confirmed enquiry. Never the name, email or message; a failure here never fails the form.
  function trackSent(payload) {
    try {
      if (!window.posthog || typeof window.posthog.capture !== "function") return;
      window.posthog.capture("enquiry sent", {
        form: payload.form_name,
        page: payload.source,
        landing_page: payload.landing_page,
        came_from: payload.came_from,
      });
    } catch (e) { /* analytics must not break the form */ }
  }

  window.GoogleForms = {
    submitToGoogleForm,
    buildPayload,
  };
})();
