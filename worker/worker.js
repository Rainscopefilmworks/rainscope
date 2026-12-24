// Rainscope Square proxy — version-controlled copy for rainscope repo.
// Deployed separately via Cloudflare Workers dashboard (not auto-deployed from this repo).
// See worker/worker.js in rainscope-site for the live deployment.
//
// Required Environment Variables:
//   - SQUARE_TOKEN: Your Square Access Token (from Square Developer Dashboard)
//   - CORS_ORIGIN: Comma-separated allowed origins (see worker/wrangler.jsonc)
//   - ALLOW_PAGES_PREVIEW: "true" also allows this project's own previews, *.rainscope.pages.dev (default: off)
//   - ALLOW_LOCALHOST: "true" also allows localhost/127.0.0.1, for local work (default: off)
//   - LOCATION_ID: If set, the only Square location orders may be made for
//   - WRITE_LIMIT: Rate limit binding for the POST routes (optional; see worker/wrangler.jsonc)
//   - SQUARE_API_BASE: Square API base URL (optional, defaults to "https://connect.squareup.com")
//     - Use "https://connect.squareup.com" for production
//     - Use "https://connect.squareupsandbox.com" for sandbox/testing
//   - SQUARE_VERSION: Square API version (optional, defaults to "2025-01-22")

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const method = req.method.toUpperCase();

    // CORS preflight
    if (method === "OPTIONS") {
      return cors(env, new Response(null, { status: 204 }), req);
    }

    // Anything that writes to Square must come from one of our own pages, and only so often.
    if (method === "POST") {
      if (!allowedOrigin(env, req.headers.get("Origin") || "")) {
        return json({ error: "Not allowed" }, 403);
      }
      if (env.WRITE_LIMIT) {
        const { success } = await env.WRITE_LIMIT.limit({
          key: req.headers.get("CF-Connecting-IP") || "unknown",
        });
        if (!success) {
          return cors(env, json({ error: "Too many requests. Please wait a minute and try again." }, 429), req);
        }
      }
    }

    try {
      // --- Health ---
      if (url.pathname === "/api/health") {
        return cors(env, json({ ok: true }), req);
      }

      // --- Catalog (fetch all pages, cached) ---
      if (url.pathname === "/api/catalog" && method === "GET") {
        const cache = caches.default;
        // One cache entry whatever the query string says, so "?bust=..." can't make us refetch every time.
        const cacheKey = new Request(url.origin + url.pathname);
        const cached = await cache.match(cacheKey);
        if (cached) return cors(env, json(await cached.json()), req);

        const types =
          "ITEM,ITEM_VARIATION,CATEGORY,IMAGE,MODIFIER,MODIFIER_LIST,TAX,MEASUREMENT_UNIT";
        const initialPath = `/v2/catalog/list?types=${encodeURIComponent(types)}`;
        const data = await squareAll(env, initialPath);

        const stored = json(data);
        stored.headers.set("Cache-Control", "public, max-age=60");
        ctx.waitUntil(cache.put(cacheKey, stored));
        return cors(env, json(data), req);
      }

      // --- Single catalog object passthrough ---
      if (url.pathname === "/api/object" && method === "GET") {
        const id = url.searchParams.get("id");
        if (!id) return cors(env, json({ error: "Missing id" }, 400), req);
        const includeRelated =
          url.searchParams.get("include_related_objects") === "false" ? "false" : "true";
        const obj = await square(
          env,
          "GET",
          `/v2/catalog/object?id=${encodeURIComponent(
            id
          )}&include_related_objects=${includeRelated}`
        );
        return cors(env, json(obj), req);
      }

      // --- Find-or-create customer by email ---
      if (url.pathname === "/api/customer" && method === "POST") {
        const body = await readBody(req);
        const given_name = text(body.given_name, 100);
        const family_name = text(body.family_name, 100);
        const email_address = text(body.email_address, 200);
        const phone_number = text(body.phone_number, 20);
        if (!email_address || !EMAIL.test(email_address)) {
          throw new BadRequest("Please enter a valid email address.");
        }

        let customer = null;
        if (email_address) {
          try {
            const found = await square(env, "POST", "/v2/customers/search", {
              query: { filter: { email_address: { exact: email_address } } },
            });
            if (found?.customers?.length) customer = found.customers[0];
          } catch {
            /* ignore */
          }
        }

        if (!customer) {
          const created = await square(env, "POST", "/v2/customers", {
            given_name,
            family_name,
            email_address,
            phone_number,
          });
          customer = created.customer;
        }

        // Only the id: the Square record holds the person's address, phone and history.
        return cors(env, json({ customer_id: customer.id }), req);
      }

      // --- Order price calculation passthrough ---
      if (url.pathname === "/api/price" && method === "POST") {
        const { order = {} } = await readBody(req);
        const priced = await square(env, "POST", "/v2/orders/calculate", {
          order: {
            location_id: location(env, order.location_id),
            line_items: catalogueLines(order.line_items),
            taxes: catalogueTaxes(order.taxes),
          },
        });
        return cors(env, json(priced), req);
      }

      // --- Estimate: create Order -> create Invoice -> (optional) publish ---
      // Body: { customer_id, location_id, line_items[], taxes?, note?, publish?, start_date?, service_date?, idempotency_key? }
      // Prices, GST and the service fee are worked out here from the catalogue, never taken from the caller.
      if (url.pathname === "/api/estimate" && method === "POST") {
        const {
          customer_id,
          location_id: askedLocation,
          line_items: askedLines = [],
          taxes: askedTaxes = [],
          publish = false,
          start_date, // ISO yyyy-mm-dd; sets invoice BALANCE due date
          service_date: askedServiceDate, // ISO yyyy-mm-dd; sets invoice sale_or_service_date
          idempotency_key,
          ...rest
        } = await readBody(req);

        if (typeof customer_id !== "string" || !customer_id || !askedLocation || !Array.isArray(askedLines) || !askedLines.length) {
          return cors(
            env,
            json(
              {
                error:
                  "Missing customer_id, location_id, or line_items (non-empty).",
              },
              400
            ),
            req
          );
        }

        const location_id = location(env, askedLocation);
        const line_items = catalogueLines(askedLines);
        const note = plainNote(rest.note);
        const service_date = /^\d{4}-\d{2}-\d{2}$/.test(askedServiceDate || "") ? askedServiceDate : null;
        const gst = await gstTaxId(env);
        const taxes = gst ? [{ catalog_object_id: gst, scope: "ORDER" }] : catalogueTaxes(askedTaxes);
        const base = await square(env, "POST", "/v2/orders/calculate", { order: { location_id, line_items } });
        const fee = Math.round((base?.order?.total_money?.amount || 0) * SERVICE_FEE_RATE);
        const service_charges = fee > 0
          ? [{ name: "Service Fee (3%)", amount_money: { amount: fee, currency: "CAD" }, calculation_phase: "TOTAL_PHASE" }]
          : [];

        const requestKey =
          typeof idempotency_key === "string" && idempotency_key.trim()
            ? idempotency_key.trim().slice(0, 192)
            : cryptoRandomId();

        // 1) Create the Order
        const orderRes = await square(env, "POST", "/v2/orders", {
          idempotency_key: requestKey,
          order: { location_id, customer_id, line_items, taxes, service_charges },
        });

        const orderId = orderRes?.order?.id;
        if (!orderId) {
          throw new Error("Square did not return an order id.");
        }

        const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(start_date || "")
          ? start_date
          : new Date().toISOString().slice(0, 10);

        // 2) Create the Invoice
        // - accepted_payment_methods -> card only
        // - payment_requests -> BALANCE with due_date (required by Square)
        // - sale_or_service_date -> service date (if provided)
        const invoiceBody = {
          invoice: {
            location_id,
            order_id: orderId,
            primary_recipient: { customer_id },
            delivery_method: "EMAIL",
            accepted_payment_methods: { card: true }, // ONLY card
            description: note || undefined,
            // Use payment_requests to set due date (Square disallows invoice.due_date directly)
            payment_requests: [
              {
                request_type: "BALANCE",
                due_date: dueDate, // yyyy-mm-dd
              },
            ],
            // Set service date (first billable day)
            ...(service_date ? { sale_or_service_date: service_date } : {}),
          },
        };

        const invRes = await square(env, "POST", "/v2/invoices", {
          idempotency_key: `${requestKey}-inv`,
          ...invoiceBody,
        });
        const invoice = invRes?.invoice;
        if (!invoice?.id) {
          throw new Error("Square did not return an invoice id.");
        }

        // 3) Optionally publish (requires version)
        let published = false;
        if (publish) {
          const id = invoice.id;
          const version = invoice.version;
          const pub = await square(
            env,
            "POST",
            `/v2/invoices/${encodeURIComponent(id)}/publish`,
            {
              version,
              idempotency_key: `${requestKey}-pub`,
            }
          );
          published = !!pub?.invoice?.status && pub.invoice.status !== "DRAFT";
        }

        return cors(
          env,
          json({
            ok: true,
            order_id: orderId,
            invoice_id: invoice.id,
            status: invoice.status,
            delivery_method: invoice.delivery_method,
            published,
          }),
          req
        );
      }

      // --- Inventory: get stock levels for catalog objects ---
      // Query params: ?catalog_object_id=xxx or ?catalog_object_ids=id1,id2,id3
      // Returns: { counts: { [catalog_object_id]: { quantity: number, state: string } } }
      if (url.pathname === "/api/inventory" && method === "GET") {
        const catalogObjectId = url.searchParams.get("catalog_object_id");
        const catalogObjectIds = url.searchParams.get("catalog_object_ids");
        
        if (!catalogObjectId && !catalogObjectIds) {
          return cors(env, json({ error: "Missing catalog_object_id or catalog_object_ids" }, 400), req);
        }

        const ids = catalogObjectIds 
          ? catalogObjectIds.split(",").map(id => id.trim()).filter(Boolean)
          : [catalogObjectId];

        if (ids.length === 0) {
          return cors(env, json({ error: "No valid catalog object IDs provided" }, 400), req);
        }

        // Batch retrieve inventory counts
        const inventoryData = await square(env, "POST", "/v2/inventory/batch-retrieve-counts", {
          catalog_object_ids: ids,
          location_ids: [], // Empty array means all locations
        });

        // Format response: { counts: { [id]: { quantity, state } } }
        const counts = {};
        if (inventoryData?.counts) {
          for (const count of inventoryData.counts) {
            const objId = count.catalog_object_id;
            counts[objId] = {
              quantity: parseInt(count.quantity || "0", 10),
              state: count.state || "CUSTOM",
            };
          }
        }

        // Include zero counts for IDs not found
        for (const id of ids) {
          if (!counts[id]) {
            counts[id] = { quantity: 0, state: "CUSTOM" };
          }
        }

        return cors(env, json({ counts }), req);
      }

      // --- Purchase: create Order -> process Payment (for shop items) ---
      // Body: { customer_id, location_id, line_items[], taxes?, note?, source_id, idempotency_key, customer_email?, customer_name?, on_request_variation_ids? }
      // source_id: payment token from Square payment form
      // customer_email: explicitly passed email (used as buyer_email_address for receipts)
      // customer_name: explicitly passed name (for reference)
      // on_request_variation_ids: optional list of variation IDs that should bypass inventory enforcement
      // Returns: { ok: true, order_id, payment_id, status }
      // Note: Square sends email receipts when buyer_email_address is provided on the payment
      if (url.pathname === "/api/purchase" && method === "POST") {
        const {
          customer_id,
          location_id: askedLocation,
          line_items: askedLines = [],
          taxes: askedTaxes = [],
          source_id, // Payment token from Square payment form
          idempotency_key, // Optional, will generate if not provided
          customer_email, // Explicitly passed email (for reference, customer should already have email)
          on_request_variation_ids = [],
          ...rest
        } = await readBody(req);

        if (!customer_id || !askedLocation || !Array.isArray(askedLines) || !askedLines.length) {
          return cors(
            env,
            json(
              {
                error:
                  "Missing customer_id, location_id, or line_items (non-empty).",
              },
              400
            ),
            req
          );
        }

        if (!source_id) {
          return cors(
            env,
            json({ error: "Missing source_id (payment token)." }, 400),
            req
          );
        }

        const location_id = location(env, askedLocation);
        const line_items = catalogueLines(askedLines);
        const taxes = catalogueTaxes(askedTaxes);
        const note = plainNote(rest.note);
        const customer_name = text(rest.customer_name, 200);

        const onRequestVariationIds = new Set(
          Array.isArray(on_request_variation_ids)
            ? on_request_variation_ids.filter((id) => typeof id === "string" && id.trim())
            : []
        );

        // 1) Check inventory availability before creating order
        const catalogObjectIds = line_items.map(li => li.catalog_object_id).filter(Boolean);
        if (catalogObjectIds.length > 0) {
          const inventoryData = await square(env, "POST", "/v2/inventory/batch-retrieve-counts", {
            catalog_object_ids: catalogObjectIds,
            location_ids: [location_id],
          });

          // Check if all items have sufficient inventory
          const inventoryMap = {};
          if (inventoryData?.counts) {
            for (const count of inventoryData.counts) {
              inventoryMap[count.catalog_object_id] = parseInt(count.quantity || "0", 10);
            }
          }

          for (const lineItem of line_items) {
            if (onRequestVariationIds.has(lineItem.catalog_object_id)) {
              continue;
            }
            const requestedQty = parseInt(lineItem.quantity || "1", 10);
            const availableQty = inventoryMap[lineItem.catalog_object_id] || 0;
            if (availableQty < requestedQty) {
              return cors(
                env,
                json({
                  error: `Insufficient inventory for item ${lineItem.catalog_object_id}. Available: ${availableQty}, Requested: ${requestedQty}`,
                  insufficient_inventory: true,
                }, 400),
                req
              );
            }
          }
        }

        // 2) Calculate order total
        let pricedOrder;
        try {
          pricedOrder = await square(env, "POST", "/v2/orders/calculate", {
            order: { location_id, line_items, taxes },
          });
        } catch (calcError) {
          throw new Error(`Failed to calculate order total: ${calcError.message}`);
        }

        const totalMoney = pricedOrder?.order?.total_money;
        if (!totalMoney || totalMoney.amount === undefined || totalMoney.amount === null) {
          throw new Error("Could not calculate order total.");
        }

        // 3) Create the Order
        // Add a pickup fulfillment in PROPOSED state so paid shop orders remain open
        // until pickup is scheduled and fulfillment is completed internally.
        const pickupFulfillment = {
          type: "PICKUP",
          state: "PROPOSED",
          pickup_details: {
            schedule_type: "ASAP",
            recipient: {
              display_name: customer_name || "Customer",
              ...(customer_email ? { email_address: customer_email } : {}),
            },
            note: "Paid order awaiting pickup scheduling and fulfillment.",
          },
        };
        const orderRes = await square(env, "POST", "/v2/orders", {
          order: {
            location_id,
            customer_id,
            line_items,
            taxes,
            ...(note ? { note } : {}),
            fulfillments: [pickupFulfillment],
          },
        });

        const orderId = orderRes?.order?.id;
        if (!orderId) {
          throw new Error("Square did not return an order id.");
        }

        // 4) Process payment
        const paymentIdempotencyKey = idempotency_key || cryptoRandomId();
        const buyerEmailAddress = (typeof customer_email === "string" ? customer_email.trim() : "");
        const hasBuyerEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(buyerEmailAddress);
        let paymentRes;
        try {
          paymentRes = await square(env, "POST", "/v2/payments", {
            source_id,
            idempotency_key: paymentIdempotencyKey,
            amount_money: totalMoney,
            order_id: orderId,
            customer_id,
            ...(hasBuyerEmail ? { buyer_email_address: buyerEmailAddress } : {}),
          });
        } catch (paymentErr) {
          const firstErr = Array.isArray(paymentErr?.square_errors) ? paymentErr.square_errors[0] : null;
          const squareCode = firstErr?.code || null;
          const squareCategory = firstErr?.category || null;
          const isDeclined = squareCategory === "PAYMENT_METHOD_ERROR" || /DECLINE/i.test(squareCode || "");
          const userMessage = isDeclined
            ? "Card was declined. Please try another card or contact your bank."
            : "Unable to process payment right now. Please try again.";

          return cors(
            env,
            json(
              {
                ok: false,
                error: userMessage,
                payment_declined: isDeclined,
                square_code: squareCode,
              },
              isDeclined ? 402 : 502
            ),
            req
          );
        }

        const payment = paymentRes?.payment;
        if (!payment?.id) {
          throw new Error("Square did not return a payment id.");
        }

        // Check payment status
        if (payment.status === "APPROVED" || payment.status === "COMPLETED") {
          return cors(
            env,
            json({
              ok: true,
              order_id: orderId,
              payment_id: payment.id,
              status: payment.status,
              receipt_url: payment.receipt_url,
              receipt_email: hasBuyerEmail ? buyerEmailAddress : null,
            }),
            req
          );
        } else {
          const statusCode = /DECLINED|FAILED|CANCELED/i.test(payment.status || "") ? 402 : 400;
          return cors(
            env,
            json({
              ok: false,
              order_id: orderId,
              payment_id: payment.id,
              status: payment.status,
              error: "Payment was not approved. Please try another card.",
              payment_declined: statusCode === 402,
            }, statusCode),
            req
          );
        }
      }

      return cors(env, new Response("Not found", { status: 404 }), req);
    } catch (err) {
      if (err instanceof BadRequest) return cors(env, json({ error: err.message }, 400), req);
      console.error("[square proxy]", url.pathname, err?.message || err);
      return cors(env, json({ error: "Something went wrong on our side. Please try again." }, 500), req);
    }
  },
};

/* ----------------------- helpers ----------------------- */

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const SERVICE_FEE_RATE = 0.03;
const MAX_BODY = 64 * 1024;
const MAX_LINES = 200;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** A problem with what the caller sent; its message is safe to show them. */
class BadRequest extends Error {}

/** The request's origin when it is one of ours, otherwise null. No list set means nobody. */
function allowedOrigin(env, origin) {
  if (!origin) return null;
  const allow = (env.CORS_ORIGIN || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (allow.includes(origin)) return origin;
  if (env.ALLOW_PAGES_PREVIEW === "true" && /^https:\/\/([\w-]+\.)?rainscope\.pages\.dev$/.test(origin)) return origin;
  if (env.ALLOW_LOCALHOST === "true" && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return origin;
  return null;
}

async function readBody(req) {
  const raw = await req.text();
  if (raw.length > MAX_BODY) throw new BadRequest("That request is too large.");
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    throw new BadRequest("Bad request.");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new BadRequest("Bad request.");
  return body;
}

/** Trimmed text up to max characters, or undefined when there is none. */
function text(value, max) {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : undefined;
}

/** The note goes into an emailed invoice, so links are taken out: nobody can send one under our name. */
function plainNote(value) {
  return (text(value, 1200) || "").replace(/(https?:\/\/|www\.)\S+/gi, "[link removed]");
}

function location(env, asked) {
  if (env.LOCATION_ID && asked !== env.LOCATION_ID) throw new BadRequest("Unknown location.");
  if (typeof asked !== "string" || !asked) throw new BadRequest("Unknown location.");
  return asked;
}

/** Order lines as catalogue ids and whole quantities only, so Square always uses the catalogue's own price. */
function catalogueLines(lines) {
  if (!Array.isArray(lines) || !lines.length || lines.length > MAX_LINES) throw new BadRequest("Check the items in your cart.");
  return lines.map((line) => {
    const id = line?.catalog_object_id;
    const quantity = String(line?.quantity ?? "");
    if (typeof id !== "string" || !/^[\w-]{1,192}$/.test(id) || !/^[1-9]\d{0,3}$/.test(quantity)) {
      throw new BadRequest("Check the items in your cart.");
    }
    return { catalog_object_id: id, quantity };
  });
}

function catalogueTaxes(taxes) {
  if (!Array.isArray(taxes)) return [];
  return taxes
    .filter((t) => typeof t?.catalog_object_id === "string" && /^[\w-]{1,192}$/.test(t.catalog_object_id))
    .slice(0, 5)
    .map((t) => ({ catalog_object_id: t.catalog_object_id, scope: "ORDER" }));
}

/** The catalogue's GST, found the same way the rentals page finds it. */
async function gstTaxId(env) {
  const { objects } = await squareAll(env, "/v2/catalog/list?types=TAX");
  return objects.find((o) => o.type === "TAX" && o.tax_data?.name?.toLowerCase().includes("gst"))?.id || null;
}

function cors(env, res, req) {
  const chosen = allowedOrigin(env, req.headers.get("Origin") || "");

  const headers = new Headers(res.headers);
  if (chosen) {
    headers.set("Access-Control-Allow-Origin", chosen);
    headers.set("Vary", "Origin");
    headers.set("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Content-Type");
    headers.set("Access-Control-Max-Age", "600");
  }
  return new Response(res.body, { status: res.status, headers });
}

function cryptoRandomId() {
  // 24-char url-safe id
  const a = new Uint8Array(16);
  crypto.getRandomValues(a);
  return [...a].map((x) => x.toString(16).padStart(2, "0")).join("");
}

async function square(env, method, path, body) {
  // Validate required environment variables
  if (!env.SQUARE_TOKEN) {
    throw new Error("SQUARE_TOKEN environment variable is not set. Please configure it in Cloudflare Workers.");
  }

  const apiBase = env.SQUARE_API_BASE || "https://connect.squareup.com";
  const res = await fetch(`${apiBase}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${env.SQUARE_TOKEN}`,
      "Square-Version": env.SQUARE_VERSION || "2025-01-22",
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const text = await res.text();
    let parsed = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
    const err = new Error(`Square ${method} ${path}: ${res.status}`);
    err.status = res.status;
    err.square_errors = Array.isArray(parsed?.errors) ? parsed.errors : [];
    err.square_response = parsed;
    throw err;
  }
  return res.json();
}

/**
 * Fetch ALL pages from /v2/catalog/list while preserving query params.
 */
async function squareAll(env, initialPath) {
  const all = { objects: [] };

  // Use URL API by adding dummy origin just for parsing
  const u = new URL(`https://dummy${initialPath}`);
  const basePath = u.pathname;
  const baseParams = new URLSearchParams(u.search);

  let cursor = null;
  do {
    const params = new URLSearchParams(baseParams.toString());
    if (cursor) params.set("cursor", cursor);

    const path = `${basePath}?${params.toString()}`;
    const page = await square(env, "GET", path);
    if (page?.objects?.length) all.objects.push(...page.objects);
    cursor = page?.cursor || null;
  } while (cursor);

  return all;
}
