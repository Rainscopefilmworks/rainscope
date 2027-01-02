#!/usr/bin/env node
/**
 * Fetches content from Sanity at build time.
 * Uses SANITY_PROJECT_ID env, else sanity.config.json (for Cloudflare Pages builds).
 * Falls back to committed _data/*.json only when no project ID is configured.
 */
require("./load-env");

const fs = require("fs");
const path = require("path");
const { getSanityConfig } = require("./sanity-config");
const { applyPunctuationFixes } = require("./punctuation");

const ROOT = path.join(__dirname, "..");
const DATA_DIR = path.join(ROOT, "_data");

const QUERIES = {
  siteSettings: `*[_type == "siteSettings"][0]`,
  sitePages: `*[_type == "page"] | order(slug asc)`,
  // Newest year first, so a new film lands at the top; sortOrder breaks ties within a year.
  films: `*[_type == "film"] | order(year desc, sortOrder asc)`,
  workReels: `*[_type == "workReel"] | order(sortOrder asc)`,
  teamMembers: `*[_type == "teamMember"] | order(sortOrder asc)`,
  liveServices: `*[_type == "liveService"] | order(sortOrder asc)`,
  liveProjects: `*[_type == "liveProject"] | order(sortOrder asc)`,
  filmworksServices: `*[_type == "filmworksService"] | order(sortOrder asc)`,
  // reels are references to workReel documents; the templates match them by title.
  filmworksPages: `*[_type == "filmworksPage"] | order(sortOrder asc){..., "reels": reels[]->title}`,
  faqItems: `*[_type == "faqItem"] | order(sortOrder asc)`,
  formCopy: `*[_type == "formCopy"][0]`,
  testimonials: `*[_type == "testimonial"] | order(sortOrder asc)`
};

// Files where a page that is not published in Sanity yet keeps its committed copy,
// matched by slug. Publishing the page in Sanity replaces the whole committed copy.
const MERGE_BY_SLUG = ["filmworksPages"];

function mergeBySlug(local, remote) {
  const slugs = new Set(remote.map((item) => item.slug));
  return [...remote, ...local.filter((item) => !slugs.has(item.slug))].sort(
    (a, b) => (a.sortOrder ?? 99) - (b.sortOrder ?? 99)
  );
}

const LEGACY_SITE = "https://rainscopefilmworks.com";
const PRIMARY_SITE = "https://rainscope.ca";
const LEGACY_MEDIA = "https://media.rainscopefilmworks.com";
const PRIMARY_MEDIA = "https://media.rainscope.ca";

function migrateLegacyUrls(value) {
  if (typeof value === "string") {
    return value
      .replaceAll(LEGACY_SITE, PRIMARY_SITE)
      .replaceAll(LEGACY_MEDIA, PRIMARY_MEDIA);
  }
  if (Array.isArray(value)) {
    return value.map(migrateLegacyUrls);
  }
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, val] of Object.entries(value)) {
      out[key] = migrateLegacyUrls(val);
    }
    return out;
  }
  return value;
}

function stripSanityMeta(value) {
  if (Array.isArray(value)) {
    return value.map(stripSanityMeta);
  }
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, val] of Object.entries(value)) {
      if (key.startsWith("_")) continue;
      out[key] = stripSanityMeta(val);
    }
    return out;
  }
  return value;
}

async function fetchFromSanity() {
  const { projectId, dataset } = getSanityConfig();

  if (!projectId) {
    console.log("[fetch-sanity] No Sanity project ID — using committed _data/*.json");
    return false;
  }

  console.log(`[fetch-sanity] Fetching ${dataset} from project ${projectId}`);

  const { createClient } = require("@sanity/client");
  const client = createClient({
    projectId,
    dataset,
    apiVersion: "2024-01-01",
    useCdn: false
  });

  for (const [filename, query] of Object.entries(QUERIES)) {
    let result = await client.fetch(query);
    result = migrateLegacyUrls(stripSanityMeta(result));
    // Staging stand-in for copy edits not yet published in Sanity (see scripts/punctuation.js).
    result = applyPunctuationFixes(result);

    const isEmpty =
      result === null ||
      result === undefined ||
      (Array.isArray(result) && result.length === 0);

    const outPath = path.join(DATA_DIR, `${filename}.json`);
    if (isEmpty && fs.existsSync(outPath)) {
      console.log(`[fetch-sanity] Skipped ${filename}.json (Sanity empty, kept local file)`);
      continue;
    }

    if (MERGE_BY_SLUG.includes(filename) && fs.existsSync(outPath)) {
      result = mergeBySlug(JSON.parse(fs.readFileSync(outPath, "utf8")), result);
    }

    fs.writeFileSync(outPath, JSON.stringify(result, null, 2) + "\n");
    console.log(`[fetch-sanity] Wrote ${filename}.json`);
  }

  return true;
}

fetchFromSanity().catch((err) => {
  console.error("[fetch-sanity] Error:", err.message);
  process.exit(1);
});
