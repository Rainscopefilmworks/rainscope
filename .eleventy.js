const { execSync } = require("child_process");

module.exports = function (eleventyConfig) {
  // Rentals backend switch (_data/rentals.js): "square" builds today's rentals and shop pages; "adam" builds the
  // AdamRMS rentals page and item pages from rentals-adam/ instead and drops the shop (website-plan decision 7);
  // redirects.njk then sends /shop/ to /rentals/.
  const rentalsAdam = (process.env.RENTALS_BACKEND || "").trim().toLowerCase() === "adam";
  if (rentalsAdam) {
    eleventyConfig.ignores.add("rentals/index.html");
    eleventyConfig.ignores.add("shop/**");
  } else {
    eleventyConfig.ignores.add("rentals-adam/**");
  }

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
  eleventyConfig.addPassthroughCopy("robots.txt");
  eleventyConfig.addPassthroughCopy("favicon.ico");
  eleventyConfig.addPassthroughCopy("worker");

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
