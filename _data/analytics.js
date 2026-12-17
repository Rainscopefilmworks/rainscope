// PostHog config. Set POSTHOG_KEY (the public "Project API key", phc_...) in the
// Cloudflare Pages build environment. When unset, no analytics code is emitted.
// POSTHOG_HOST is https://us.i.posthog.com (US cloud, default) or https://eu.i.posthog.com.
module.exports = {
  posthogKey: process.env.POSTHOG_KEY || "",
  posthogHost: process.env.POSTHOG_HOST || "https://us.i.posthog.com",
};
