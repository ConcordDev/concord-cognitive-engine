const HOUR = 3_600_000;
export const STRIPE_RECONCILIATION_WINDOW_MS = 48 * HOUR;
const PAGE_SIZE = 100;

function objectId(value) {
  return typeof value === "string" ? value : value?.id || null;
}

async function listPages(resource, params, name) {
  if (typeof resource?.list !== "function") throw new Error(`stripe_${name}_list_unavailable`);
  const data = [];
  let startingAfter = null;
  while (true) {
    const page = await resource.list({
      ...params,
      limit: PAGE_SIZE,
      ...(startingAfter ? { starting_after: startingAfter } : {}),
    });
    if (!Array.isArray(page?.data)) throw new Error(`stripe_${name}_invalid_page`);
    data.push(...page.data);
    if (!page.has_more) return data;
    const next = page.data.at(-1)?.id;
    if (!next || next === startingAfter) throw new Error(`stripe_${name}_pagination_failed`);
    startingAfter = next;
  }
}

/** Read-only, complete Stripe pages covering the same recent window. */
export async function readStripeReconciliationWindow(stripeClient, { now = Date.now() } = {}) {
  if (!stripeClient) throw new Error("stripe_not_configured");
  const sinceSeconds = Math.floor((now - STRIPE_RECONCILIATION_WINDOW_MS) / 1000);
  const untilSeconds = Math.floor(now / 1000);
  const params = { created: { gte: sinceSeconds, lte: untilSeconds } };
  const [events, balanceTransactions] = await Promise.all([
    listPages(stripeClient.events, params, "events"),
    listPages(stripeClient.balanceTransactions, {
      ...params,
      expand: ["data.source"],
    }, "balance_transactions"),
  ]);
  return { events, balanceTransactions, sinceSeconds };
}

function paymentIdentifiers(obj) {
  return new Set([
    obj?.id,
    objectId(obj?.payment_intent),
    objectId(obj?.latest_charge),
    objectId(obj?.charge),
  ].filter(Boolean));
}

function balanceTransactionMatches(balanceTransaction, identifiers) {
  const source = balanceTransaction?.source;
  return identifiers.has(objectId(source))
    || identifiers.has(objectId(source?.payment_intent))
    || identifiers.has(objectId(source?.charge))
    || identifiers.has(objectId(balanceTransaction?.payment_intent));
}

function ledgerRefForPaymentIntent(db, paymentIntentId) {
  if (!paymentIntentId) return null;
  try {
    return db.prepare(`SELECT ref_id FROM economy_ledger
      WHERE status = 'complete' AND ref_id IS NOT NULL AND json_valid(metadata_json)
        AND json_extract(metadata_json, '$.stripePaymentIntentId') = ?
      ORDER BY created_at DESC LIMIT 1`).get(paymentIntentId)?.ref_id || null;
  } catch {
    return null;
  }
}

function tokenPurchaseEvent(event) {
  const obj = event?.data?.object || {};
  const metadata = obj.metadata || {};
  return metadata.purpose === "TOKEN_PURCHASE"
    || Boolean(metadata.ledgerRefId || metadata.refundOfRefId);
}

/**
 * Convert Stripe's read model to the webhook shape consumed by
 * ingestStripeEvent. Stripe's net settlement, not the gross checkout charge,
 * is the dollar amount that must back the mint. The session id is the stable
 * ledger reference used by the signed webhook writer.
 */
export function adaptStripeReconciliationWindow(db, { events = [], balanceTransactions = [] } = {}) {
  const adapted = [];
  const usedTransactions = new Set();

  for (const event of events) {
    if (!tokenPurchaseEvent(event)) continue;
    const obj = event.data?.object || {};
    const metadata = { ...(obj.metadata || {}) };
    const paymentIntentId = objectId(obj.payment_intent);
    const inferredRef = metadata.ledgerRefId || metadata.refundOfRefId
      || (obj.id && event.type.startsWith("checkout.session.")
        ? `stripe_checkout:${obj.id}` : null)
      || ledgerRefForPaymentIntent(db, paymentIntentId);
    if (!inferredRef && !metadata.ledgerRefId) continue;
    metadata.ledgerRefId = inferredRef;

    const identifiers = paymentIdentifiers(obj);
    const transaction = balanceTransactions.find((candidate) =>
      Number.isInteger(candidate?.net) && candidate.net > 0
      && balanceTransactionMatches(candidate, identifiers));
    if (transaction) usedTransactions.add(transaction.id);

    adapted.push({
      ...event,
      data: {
        ...event.data,
        object: {
          ...obj,
          metadata,
          ...(transaction
            ? { amount_total: transaction.net, amount: transaction.net, reconciliationBalanceTransactionId: transaction.id }
            : {}),
        },
      },
    });
  }

  // A balance transaction is also evidence of payment if a webhook event was
  // not retained. Only coin-purchase transactions are candidates: source
  // metadata or an existing ledger payment-intent marker proves that link.
  for (const transaction of balanceTransactions) {
    if (!transaction?.id || usedTransactions.has(transaction.id)
      || !Number.isInteger(transaction.net) || transaction.net <= 0) continue;
    const source = transaction.source || {};
    const metadata = typeof source === "object" ? (source.metadata || {}) : {};
    const paymentIntentId = objectId(source?.payment_intent) || objectId(transaction.payment_intent);
    const ledgerRefId = metadata.ledgerRefId || metadata.refundOfRefId
      || ledgerRefForPaymentIntent(db, paymentIntentId);
    if (!ledgerRefId && metadata.purpose !== "TOKEN_PURCHASE") continue;
    adapted.push({
      id: `evt_balance_${transaction.id}`,
      type: "charge.succeeded",
      created: transaction.created,
      livemode: transaction.livemode,
      data: {
        object: {
          id: source.id || transaction.id,
          amount: transaction.net,
          currency: transaction.currency,
          metadata: {
            ...metadata,
            ledgerRefId: ledgerRefId
              || `stripe_payment_intent:${paymentIntentId || transaction.id}`,
          },
          reconciliationBalanceTransactionId: transaction.id,
        },
      },
    });
  }
  return adapted;
}
