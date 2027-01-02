const { execSync } = require("child_process");
const fs = require("fs");

// Small copies of big photos and the hero video (see scripts/optimize-media.mjs).
// Only touches <img src>, data-images, data-poster and <source src>; meta tags and schema keep the originals.
function loadMediaOpt() {
  try {
    return JSON.parse(fs.readFileSync("_data/mediaOpt.json", "utf8"));
  } catch (err) {
    return {};
  }
}
// Muted background videos only (the small copies have no sound track).
const SMALL_VIDEOS = {
  "https://media.rainscope.ca/hero-videov3.mp4": "/assets/filmworks/hero-reel-web.mp4",
  "https://media.rainscope.ca/work/work-9.mp4": "/assets/filmworks/work-9-preview-web.mp4",
};

module.exports = function (eleventyConfig) {
  eleventyConfig.addGlobalData("buildVersion", () => {
    try {
      return execSync("git rev-parse --short HEAD").toString().trim();
    } catch (err) {
      return String(Date.now());
    }
  });

  // Current year in Vancouver, taken at build time, for the footer copyright.
  eleventyConfig.addGlobalData("buildYear", () =>
    new Intl.DateTimeFormat("en-CA", { timeZone: "America/Vancouver", year: "numeric" }).format(new Date())
  );

  eleventyConfig.addTransform("mediaOpt", (content, outputPath) => {
    if (!outputPath || !outputPath.endsWith(".html")) return content;
    const opt = loadMediaOpt();
    const pick = (url, size) => (opt[url] && opt[url][size]) || url;
    let out = content.replace(/data-images='([^']*)'/g, (m, json) =>
      `data-images='${json.replace(/https:\/\/media\.rainscope\.ca\/[^"&\\\s]+/g, (u) => pick(u, "full"))}'`
    );
    out = out.replace(/(<img\b[^>]*?\ssrc=")([^"]+)(")/g, (m, a, u, c) => a + pick(u, "card") + c);
    out = out.replace(/(style="[^"]*url\(')([^']+)('\))/g, (m, a, u, c) => a + pick(u, "card") + c);
    out = out.replace(/(\sdata-poster=")([^"]+)(")/g, (m, a, u, c) => a + pick(u, "card") + c);
    for (const [from, to] of Object.entries(SMALL_VIDEOS)) {
      out = out.split(`<source src="${from}"`).join(`<source src="${to}"`);
      out = out.split(`<source data-src="${from}"`).join(`<source data-src="${to}"`);
    }
    return out;
  });

  eleventyConfig.addPassthroughCopy("css");
  eleventyConfig.addPassthroughCopy("js");
  eleventyConfig.addPassthroughCopy("assets");
  eleventyConfig.addPassthroughCopy("_headers");
  eleventyConfig.addPassthroughCopy("_redirects");
  eleventyConfig.addPassthroughCopy("robots.txt");
  eleventyConfig.addPassthroughCopy("favicon.ico");

  eleventyConfig.addFilter("basePath", (url) => {
    if (!url || url === "/") return "";
    const depth = url.split("/").filter(Boolean).length;
    return "../".repeat(depth);
  });

  eleventyConfig.addFilter("youtubeId", (embed) => {
    if (!embed) return "";
    const match = String(embed).match(/embed\/([^?&]+)/);
    return match ? match[1] : "";
  });

  eleventyConfig.addFilter("truncate", (str, len = 80) => {
    if (!str || str.length <= len) return str || "";
    return str.slice(0, len).trim() + "...";
  });

  eleventyConfig.addFilter("slug", (str) => {
    if (!str) return "";
    return String(str)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  });

  eleventyConfig.addFilter("mediaUrl", (url, base = "") => {
    if (!url) return "";
    if (/^https?:\/\//.test(url)) return url;
    return `${base}${url}`;
  });

  // Alt text for Live page production photos, looked up by file name (no extension).
  const livePhotoAlt = require("./_data/livePhotoAlt.json");
  eleventyConfig.addFilter("livePhotoAlt", (url) => {
    const stem = String(url || "").split("?")[0].split("/").pop().replace(/\.[^.]+$/, "");
    return livePhotoAlt[stem] || "";
  });

  eleventyConfig.addFilter("cad", (n) =>
    typeof n === "number" ? n.toLocaleString("en-CA", { style: "currency", currency: "CAD" }) : ""
  );

  // Day rate for gear cards: "$30" when whole, "$2.50" otherwise.
  eleventyConfig.addFilter("dayPrice", (n) => {
    const v = Number(n);
    if (!Number.isFinite(v)) return "";
    return "$" + (Number.isInteger(v) ? String(v) : v.toFixed(2));
  });

  eleventyConfig.addFilter("isoDate", (d) => new Date(d).toISOString().slice(0, 10));

  eleventyConfig.addFilter("readableDate", (d) =>
    new Date(d).toLocaleDateString("en-CA", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" })
  );

  // JSON for <script type="application/ld+json">: escape <, >, & so text can't close the script tag.
  eleventyConfig.addFilter("jsonld", (value) =>
    JSON.stringify(value ?? null)
      .replace(/</g, "\\u003c")
      .replace(/>/g, "\\u003e")
      .replace(/&/g, "\\u0026")
  );

  eleventyConfig.addFilter("json", (value) => JSON.stringify(value ?? null));

  eleventyConfig.addFilter("withTag", (items, tag) => {
    if (!tag || !Array.isArray(items)) return items || [];
    return items.filter((item) => Array.isArray(item.tags) && item.tags.includes(tag));
  });

  eleventyConfig.addFilter("byTag", (items, tag) => {
    if (!tag || !Array.isArray(items)) return items || [];
    return items.filter((item) => item.tag === tag);
  });

  return {
    dir: {
      input: ".",
      includes: "_includes",
      data: "_data",
      output: "_site"
    },
    htmlTemplateEngine: "njk",
    markdownTemplateEngine: "njk",
    templateFormats: ["html", "njk", "md"]
  };
};
