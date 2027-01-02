// Discord embed for a website enquiry. Modelled on the app's booking card (booking-alerts.ts).
// Plain ES module, no dependencies. Every visitor value is escaped so it cannot format, mention
// or link anything; http(s) URLs stay as typed so they remain tappable.

const FORMS = {
  filmworks_project_planner: {
    heading: "New Filmworks Project Enquiry", brand: "Filmworks", color: 0x31e880,
    fields: [], bodyLabel: "💬 **Project Details:**", body: "project_details",
  },
  live_event_inquiry: {
    heading: "New Live Event Enquiry", brand: "Live", color: 0xba8fff,
    fields: [["**Event Date:**", "event_date"], ["**Event Size:**", "event_size"]],
  },
  rental_quote_request: {
    heading: "New Rental Quote Request", brand: "Rentals", color: 0x0094c6,
    fields: [["**Pickup:**", "pickup_date"], ["**Return:**", "dropoff_date"]],
    bodyLabel: "💬 **Gear and Notes:**", body: "gear_and_notes",
  },
};

const MAX_DESCRIPTION = 4096;
const SHOW_LIMIT = 1500; // characters of long text shown when the full copy is in the email or sheet
const URL_RE = /https?:\/\/[^\s<>]+/g;
const SPECIAL = /[\\*_~`|><#+\-\[\]()@]/g;
const EMAIL_RE = /^[A-Za-z0-9.+_-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;

// Escapes markdown and mention characters, keeps http(s) URLs as typed, and escapes the dot of any
// line-start list number (optional leading spaces, e.g. "2. body" or "  10. x").
function escText(raw) {
  let out = "";
  let last = 0;
  for (const m of raw.matchAll(URL_RE)) {
    out += raw.slice(last, m.index).replace(SPECIAL, "\\$&") + m[0];
    last = m.index + m[0].length;
  }
  out += raw.slice(last).replace(SPECIAL, "\\$&");
  return out.replace(/^([ \t]*\d+)\./gm, "$1\\.");
}

// Single-line value: whitespace and newlines become one space.
const one = (s) => escText(String(s ?? "").replace(/\s+/g, " ").trim());

// Multi-line text: \r\n normalised, control characters stripped (except \n), 3+ newlines become 2.
const multi = (s) =>
  String(s ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

function emailOut(s) {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return EMAIL_RE.test(t) ? `<${t}>` : one(t);
}

function phoneOut(s) {
  const raw = String(s ?? "").replace(/\s+/g, " ").trim();
  const d = raw.replace(/[\s.\-()\[\]]/g, "");
  if (/^\d{10}$/.test(d)) return `<+1${d}>`;
  if (/^1\d{10}$/.test(d)) return `<+${d}>`;
  if (/^\+\d{8,15}$/.test(d)) return `<${d}>`;
  return one(raw);
}

// Cuts s back to its last whitespace when that is within 80 characters of the end.
function backToSpace(s) {
  const w = s.search(/\s\S*$/);
  return w > 0 && s.length - w <= 80 ? s.slice(0, w) : s;
}

// The longest prefix of raw (by code point) whose escaped form fits the budget.
// If the cut falls inside a URL, it moves back to the last whitespace when that is within 80 characters.
function fitEscaped(raw, budget) {
  const cps = Array.from(raw);
  let lo = 0;
  let hi = cps.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (escText(cps.slice(0, mid).join("")).length <= budget) lo = mid;
    else hi = mid - 1;
  }
  let cut = cps.slice(0, lo).join("");
  const inUrl = [...raw.matchAll(URL_RE)].some((m) => m.index < cut.length && cut.length < m.index + m[0].length);
  if (inUrl) cut = backToSpace(cut);
  return escText(cut);
}

export function enquiryCard({ formName, values = {}, service = "", source = "", submittedAt, warning = "", fullCopyIn = "" }) {
  const f = FORMS[formName];
  if (!f) throw new Error(`enquiryCard: unknown form ${formName}`);
  const v = values;

  const groups = [];
  if (warning) groups.push([`⚠️ **${warning}**`]);
  groups.push([`🆕 **${f.heading}**`]);
  const customer = [`**Customer:** ${one(v.name)}`, `📧 ${emailOut(v.email)}`];
  if (String(v.phone ?? "").trim()) customer.push(`📞 ${phoneOut(v.phone)}`);
  groups.push(customer);
  if (f.fields.length) groups.push(f.fields.map(([label, key]) => `${label} ${one(v[key])}`));
  groups.push([`📋 **Service:** ${service}`]);

  let description = groups.map((g) => g.join("\n")).join("\n\n");
  if (f.body) {
    let raw = multi(v[f.body]);
    // With a full copy elsewhere, show at most 1500 characters of the long text here.
    let limited = false;
    if (fullCopyIn && Array.from(raw).length > SHOW_LIMIT) {
      raw = backToSpace(Array.from(raw).slice(0, SHOW_LIMIT).join(""));
      limited = true;
    }
    const whole = `${description}\n\n${f.bodyLabel}\n${escText(raw)}`;
    if (!limited && whole.length <= MAX_DESCRIPTION) {
      description = whole;
    } else {
      const note = fullCopyIn ? `\n\n_Cut short. The full message is in ${fullCopyIn}._` : "\n\n_Cut short._";
      const prefix = `${description}\n\n${f.bodyLabel}\n`;
      const budget = MAX_DESCRIPTION - prefix.length - note.length;
      description = prefix + fitEscaped(raw, Math.max(0, budget)) + note;
    }
  }

  return {
    embeds: [{
      description,
      color: f.color,
      footer: { text: `Rainscope ${f.brand} · Source: ${source}` },
      timestamp: submittedAt,
    }],
  };
}
