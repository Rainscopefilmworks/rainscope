// Applies the punctuation map to fetched Sanity copy: a string that equals a key is replaced
// by its value, so em dashes in client copy become commas, colons or new sentences.
// Staging stand-in: the same edits must be published in Sanity, then delete this map and the call.
const fixes = require("./punctuation-fixes.json");

function applyPunctuationFixes(value, map = fixes) {
  if (typeof value === "string") {
    return Object.prototype.hasOwnProperty.call(map, value) ? map[value] : value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => applyPunctuationFixes(item, map));
  }
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, val] of Object.entries(value)) {
      out[key] = applyPunctuationFixes(val, map);
    }
    return out;
  }
  return value;
}

module.exports = { applyPunctuationFixes };
