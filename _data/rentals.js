// Which backend the rentals page books through, and (on AdamRMS) the gear catalog for the item pages.
//
//   RENTALS_BACKEND   "square" (default: today's page, unchanged) or "adam" (AdamRMS through the rentals Worker)
//   RENTALS_API_BASE  where the browser and this build reach the rentals Worker. Empty on production: the Worker is
//                     on rainscope.ca/api/rentals/*. Previews use its workers.dev address; local dev its wrangler dev.
//
// Set both in Cloudflare Pages → Settings → Variables, separately for Production and Preview. Go-live day flips
// Production's RENTALS_BACKEND to "adam" and redeploys; rolling back is the reverse. See rentals-worker/README.md.
//
// On "adam" the build fails if the catalog can't be read, so Pages keeps serving the last good deployment rather
// than a rentals page without its item pages.

const SITE = "https://rainscope.ca";

module.exports = async function () {
  const backend = (process.env.RENTALS_BACKEND || "square").trim().toLowerCase() === "adam" ? "adam" : "square";
  const apiBase = (process.env.RENTALS_API_BASE || "").trim().replace(/\/+$/, "");
  if (backend !== "adam") return { backend, apiBase, items: [], categories: [] };

  const res = await fetch(`${apiBase || SITE}/api/rentals/catalog`, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`RENTALS_BACKEND=adam but the rentals catalog answered ${res.status}`);
  const catalog = await res.json();
  if (!Array.isArray(catalog.items)) throw new Error("RENTALS_BACKEND=adam but the rentals catalog has no items");

  const items = catalog.items.map((it) => ({
    ...it,
    related: catalog.items.filter((o) => o.category.slug === it.category.slug && o.slug !== it.slug).slice(0, 12),
    paragraphs: String(it.description || "").split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean),
    ld: productLd(it),
  }));
  console.log(`[rentals] AdamRMS catalog v${catalog.version}: ${items.length} items`);
  return { backend, apiBase, version: catalog.version, currency: catalog.currency, categories: catalog.categories || [], items };
};

// schema.org Product for an item page: the day rate as a per-day price, so search engines can show it
function productLd(it) {
  const url = `${SITE}/rentals/${it.slug}/`;
  const price = (it.dayRate.cents / 100).toFixed(2);
  return {
    "@context": "https://schema.org", "@type": "Product", name: it.name, url, category: it.category.name,
    description: it.description || it.summary || `Rent the ${it.name} in Vancouver from Rainscope Rentals, ${it.dayRate.display} a day.`,
    ...(it.photos.length ? { image: it.photos } : {}),
    ...(it.manufacturer ? { brand: { "@type": "Brand", name: it.manufacturer } } : {}),
    offers: {
      "@type": "Offer", url, priceCurrency: it.dayRate.currency, price,
      priceSpecification: { "@type": "UnitPriceSpecification", price, priceCurrency: it.dayRate.currency, unitCode: "DAY",
        referenceQuantity: { "@type": "QuantitativeValue", value: 1, unitCode: "DAY" } },
      availability: "https://schema.org/InStock", seller: { "@type": "Organization", name: "Rainscope" },
    },
  };
}
