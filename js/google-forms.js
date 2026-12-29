(function () {
  const PROJECT_TYPE_LABELS = {
    narrative: "Narrative Film / Cinematic Collaboration",
    commercial: "High-End Commercial Campaign",
    corporate: "Corporate Production (Monthly Retainer)",
    corporate_video: "Corporate Video Project",
    testimonial: "Testimonial / Interview Video",
    music: "Music Video Production",
    other: "Specialized Cinematography / Other",
  };

  const LIVE_SCOPE_LABELS = {
    internal: "Intimate / Boardroom (up to 100 guests)",
    medium: "Mid-Size Corporate or Performance (100-500 guests)",
    large: "Large Venue or Festival (500+ guests)",
  };

  function buildPayload(form) {
    const get = (name) => (form.elements[name] ? String(form.elements[name].value || "").trim() : "");
    const payload = {
      name: get("name"),
      email: get("email"),
      website: get("website"), // honeypot, must stay empty
      source: window.location.pathname || "unknown",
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
    let res;
    try {
      res = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildPayload(form)),
      });
    } catch (e) {
      throw new Error("Network error");
    }
    if (!res.ok) throw new Error("Send failed (" + res.status + ")");
    const body = await res.json().catch(() => ({}));
    if (!body.ok) throw new Error("Send failed");
  }

  window.GoogleForms = {
    submitToGoogleForm,
    buildPayload,
  };
})();
