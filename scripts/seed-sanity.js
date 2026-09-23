#!/usr/bin/env node
/**
 * Seeds Sanity from committed _data/*.json files.
 * Usage: SANITY_PROJECT_ID=xxx SANITY_TOKEN=xxx node scripts/seed-sanity.js
 *
 * WARNING: this is a one-way, overwriting sync (local -> Sanity), the
 * reverse of the normal fetch-data flow. Every document matched by id gets
 * createOrReplace'd with the local JSON's content, so if Sanity has been
 * edited directly in Studio since _data/*.json was last pulled, those edits
 * get silently clobbered. Run `npm run fetch-data` first if you're not sure
 * local is current. Only film/liveProject orphans (docs in Sanity but not
 * locally) are ever deleted, and only when SEED_DELETE_ORPHANS=true.
 */
require("./load-env");

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const DATA = path.join(ROOT, "_data");

async function main() {
  const projectId = process.env.SANITY_PROJECT_ID;
  const token = process.env.SANITY_TOKEN;
  const dataset = process.env.SANITY_DATASET || "production";

  if (!projectId || !token) {
    console.error("\n[seed-sanity] Missing credentials.");
    console.error("  1. Open https://www.sanity.io/manage → your project → API → Tokens");
    console.error("  2. Create a token with Editor permissions");
    console.error("  3. Add to .env: SANITY_TOKEN=your-token-here\n");
    process.exit(1);
  }

  const { createClient } = require("@sanity/client");
  const client = createClient({
    projectId,
    dataset,
    token,
    apiVersion: "2024-01-01",
    useCdn: false
  });

  const siteSettings = JSON.parse(fs.readFileSync(path.join(DATA, "siteSettings.json"), "utf8"));
  await client.createOrReplace({ _id: "siteSettings", _type: "siteSettings", ...siteSettings });
  console.log("Seeded siteSettings");

  const formCopy = JSON.parse(fs.readFileSync(path.join(DATA, "formCopy.json"), "utf8"));
  await client.createOrReplace({ _id: "formCopy", _type: "formCopy", ...formCopy });
  console.log("Seeded formCopy");

  function docId(type, item, index) {
    const key = item.slug || item.title || item.question || item.name || `${type}-${index}`;
    return `${type}-${String(key).toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  }

  for (const [file, type] of [
    ["sitePages.json", "page"],
    ["films.json", "film"],
    ["workReels.json", "workReel"],
    ["teamMembers.json", "teamMember"],
    ["liveServices.json", "liveService"],
    ["liveProjects.json", "liveProject"],
    ["filmworksServices.json", "filmworksService"],
    ["faqItems.json", "faqItem"],
    ["testimonials.json", "testimonial"]
  ]) {
    const items = JSON.parse(fs.readFileSync(path.join(DATA, file), "utf8"));
    const list = Array.isArray(items) ? items : [items];
    const seen = new Set();
    const seededIds = [];

    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      const id = docId(type, item, i);
      if (seen.has(id)) {
        console.warn(`[seed-sanity] Skipped duplicate ${type}: ${item.title || item.question || id}`);
        continue;
      }
      seen.add(id);
      seededIds.push(id);
      await client.createOrReplace({ _id: id, _type: type, ...item });
    }

    if (type === "film" || type === "liveProject") {
      const existing = await client.fetch(`*[_type == "${type}"]._id`);
      const orphans = existing.filter((id) => !seededIds.includes(id));
      if (orphans.length && process.env.SEED_DELETE_ORPHANS === "true") {
        for (const orphanId of orphans) {
          await client.delete(orphanId);
          console.log(`[seed-sanity] Removed orphan ${type}: ${orphanId}`);
        }
      } else if (orphans.length) {
        console.warn(
          `[seed-sanity] ${orphans.length} ${type} document(s) exist in Sanity but not in local _data — ` +
          `NOT deleting (this is what silently deleted a real live project once already). ` +
          `They're most likely content added directly in Studio since the last fetch-data run: ${orphans.join(", ")}\n` +
          `  Run 'npm run fetch-data' first to pull them down, or re-run with SEED_DELETE_ORPHANS=true if you're sure they should go.`
        );
      }
    }

    console.log(`Seeded ${seededIds.length} ${type} document(s)`);
  }

  console.log("Done.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
