// economy/services-money.js
// The services-only payment switch: CONCORD_SERVICES_MONEY_LIVE.
//
// Default OFF, and only the exact string "1" turns it on, like the global
// CONCORD_MONEY_LIVE in money-gate.js (which this file reads and never
// changes). With only this switch on, operators can sell the named services
// in economy/operator-sales.js and be paid their share of those sales. Every
// other payment stays off.

import { moneyLive } from "./money-gate.js";

/** May operators sell named services? Says nothing about any other payment. */
export function servicesMoneyLive(env = process.env) {
  return env?.CONCORD_SERVICES_MONEY_LIVE === "1";
}

/**
 * True when operator services are the ONLY thing money is on for.
 *
 * Selling services needs a real Stripe key on the server. The apps that charge
 * a card into their user's own Stripe account (retail, accounting, government,
 * services) otherwise ask only whether that key exists, so they check this
 * before starting a charge.
 */
export function onlyServicesLive(env = process.env) {
  return servicesMoneyLive(env) && !moneyLive(env);
}
