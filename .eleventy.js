const { execSync } = require("child_process");

module.exports = function (eleventyConfig) {
  eleventyConfig.addGlobalData("buildVersion", () => {
    try {
      return execSync("git rev-parse --short HEAD").toString().trim();
    } catch (err) {
      return String(Date.now());
    }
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

  eleventyConfig.addFilter("cad", (n) =>
    typeof n === "number" ? n.toLocaleString("en-CA", { style: "currency", currency: "CAD" }) : ""
  );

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
