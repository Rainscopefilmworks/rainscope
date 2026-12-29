// Makes small copies of big photos hosted at media.rainscope.ca and writes _data/mediaOpt.json.
// The site build swaps the originals for these copies in <img src>, data-images and data-poster
// (see the mediaOpt transform in .eleventy.js). Originals in R2 are never touched.
// Run when new big photos are added in Sanity:  node scripts/optimize-media.mjs
// Needs ImageMagick (`convert`). Only photos over 300 KB are processed.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "assets", "media-opt");
mkdirSync(outDir, { recursive: true });
const MIN_BYTES = 300 * 1024;
const SIZES = { card: 1000, full: 2000 };

const urls = new Set();
for (const f of ["liveProjects.json", "testimonials.json", "films.json", "teamMembers.json"]) {
  let text;
  try { text = readFileSync(join(root, "_data", f), "utf8"); } catch { continue; }
  for (const m of text.matchAll(/https:\/\/media\.rainscope(?:filmworks)?\.(?:ca|com)\/[^"'\s)]+\.(?:jpe?g)/gi)) {
    urls.add(m[0].replace("rainscopefilmworks.com", "rainscope.ca"));
  }
}

const manifest = {};
for (const url of [...urls].sort()) {
  const head = await fetch(url, { method: "HEAD" });
  const bytes = Number(head.headers.get("content-length") || 0);
  if (bytes < MIN_BYTES) continue;
  const buf = Buffer.from(await (await fetch(url)).arrayBuffer());
  const hash = createHash("sha1").update(buf).digest("hex").slice(0, 8);
  const base = url.split("/").pop().replace(/\.jpe?g$/i, "").replace(/[^a-zA-Z0-9_-]/g, "");
  const tmp = join(outDir, `.src-${base}.jpg`);
  writeFileSync(tmp, buf);
  const entry = {};
  for (const [name, width] of Object.entries(SIZES)) {
    const file = `${base}-${width}-${hash}.jpg`;
    execFileSync("convert", [tmp, "-auto-orient", "-resize", `${width}x${width}>`, "-strip",
      "-sampling-factor", "4:2:0", "-interlace", "Plane", "-quality", name === "card" ? "76" : "80", join(outDir, file)]);
    entry[name] = `/assets/media-opt/${file}`;
  }
  execFileSync("rm", [tmp]);
  manifest[url] = entry;
  console.log(`${url} ${(bytes / 1e6).toFixed(1)}MB -> ${entry.card}`);
}
writeFileSync(join(root, "_data", "mediaOpt.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(`${Object.keys(manifest).length} photos optimized`);
