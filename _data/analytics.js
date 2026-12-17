// PostHog config. Set POSTHOG_KEY (the public "Project API key", phc_...) in the
// Cloudflare Pages build environment. POSTHOG_KEY overrides the built-in default.
// POSTHOG_HOST is https://us.i.posthog.com (US cloud, default) or https://eu.i.posthog.com.
module.exports = {
  // Public project key (safe to commit; it is visible in page source anyway).
  posthogKey: process.env.POSTHOG_KEY || "phc_ruTFhVmEAgKpaHGxDdBYSXvodGafbLCiM4KrC46BaWYq",
  posthogHost: process.env.POSTHOG_HOST || "https://us.i.posthog.com",
};
