#!/usr/bin/env node
/**
 * Loads _data/filmworksPages.json into Sanity as DRAFTS (type filmworksPage).
 * Nothing goes live until each draft is published in Studio.
 * Existing drafts and published pages are left alone, so Studio edits are never overwritten.
 *
 *   node scripts/seed-filmworks-pages.js --print      prints the documents, needs no token
 *   SANITY_TOKEN=xxx node scripts/seed-filmworks-pages.js
 *
 * Deploy the Studio first (cd studio && npm run deploy), or it won't know the document type.
 */
require("./load-env");

const { getSanityConfig } = require("./sanity-config");
const pages = require("../_data/filmworksPages.json");

const slugify = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-");
const keyed = (list, type) => (list || []).map((item, i) => ({ _key: `${type}-${i}`, _type: type, ...item }));

const docs = pages.map(({ reels, covers, steps, costItems, faqs, ...page }) => ({
  _id: `drafts.filmworksPage-${page.slug}`,
  _type: "filmworksPage",
  ...page,
  covers: keyed(covers, "textItem"),
  steps: keyed(steps, "textItem"),
  costItems: keyed(costItems, "textItem"),
  faqs: keyed(faqs, "faq"),
  // Work reel ids are workReel-{title}, as seeded by seed-sanity.js.
  reels: (reels || []).map((title, i) => ({ _key: `reel-${i}`, _type: "reference", _ref: `workReel-${slugify(title)}` }))
}));

async function main() {
  if (process.argv.includes("--print")) {
    console.log(JSON.stringify(docs, null, 2));
    return;
  }
  const { projectId, dataset } = getSanityConfig();
  const token = process.env.SANITY_TOKEN;
  if (!token) throw new Error("SANITY_TOKEN is missing (needs Editor permissions)");
  const { createClient } = require("@sanity/client");
  const client = createClient({ projectId, dataset, token, apiVersion: "2024-01-01", useCdn: false });
  for (const doc of docs) {
    const publishedId = doc._id.replace("drafts.", "");
    if (await client.fetch("count(*[_id in $ids])", { ids: [doc._id, publishedId] })) {
      console.log(`[seed-filmworks-pages] Skipped ${publishedId} (already in Sanity)`);
      continue;
    }
    await client.create(doc);
    console.log(`[seed-filmworks-pages] Created draft ${publishedId}`);
  }
}

main().catch((err) => {
  console.error("[seed-filmworks-pages]", err.message);
  process.exit(1);
});
