
// CI-14 black market (Crime World). Sparks-only variant of the
// CI-02 world-market boundary: CC denominations refused, ccMoved
// 0. Licence gate STILL enforced (classifyProvenance): blocked_
// pending and in_game_only raw (Mixamo) artifacts refused even
// here — a black market is not a licence laundry. Fictional-
// traffic-only: sender_kind must be npc/emergent (black-market.js
// founder ruling); user/system traffic refused. AD-A27 heat
// integration: caller supplies crimeHeatState shape; heat at
// HEAT_MAX is too hot to trade (refused), suspicion string passes
// through from the substrate, never re-derived here. Quote only:
// settlement stays with the Sparks substrate. Game-systems only.
// Behind cf.economy.blackMarketCrime (default OFF).
import { classifyProvenance } from "./asset-license-gate.js";
import { HEAT_MAX } from "./concordia-crime-heat.js";
const CC_NAMES = new Set(["cc", "concord_coin", "concordia_credits",
  "concord-coin", "credits"]);
const FICTIONAL = new Set(["npc", "emergent"]);
export function blackMarketQuote({ worldId = null, artifact = null,
    senderKind = null, priceSparks = null, currency = "sparks",
    heatState = null } = {}) {
  const deny = (reason, extra = {}) =>
    ({ ok: false, reason, ccMoved: 0, ...extra });
  if (worldId !== "crime")
    {return deny("black-market-is-crime-world-only", { worldId });}
  if (CC_NAMES.has(String(currency).toLowerCase()))
    {return deny("cc-refused-black-market-is-sparks-only");}
  if (!FICTIONAL.has(String(senderKind || "")))
    {return deny("fictional-traffic-only-user-system-refused");}
  if (!artifact?.id) return deny("missing-artifact");
  if (!Number.isFinite(priceSparks) || priceSparks <= 0)
    {return deny("price-sparks-required-from-listing-record");}
  const c = classifyProvenance(artifact);
  if (c.licenseClass !== "tradeable")
    {return deny(`licence-${c.licenseClass}-refused-even-on-black-market`,
      { licenseClass: c.licenseClass });}
  const heat = Number.isFinite(heatState?.heat) ? heatState.heat : null;
  if (heat !== null && heat >= HEAT_MAX)
    {return deny("too-hot-heat-at-max-refused",
      { heat, heatMax: HEAT_MAX, suspicion: heatState.suspicion ?? null });}
  return { ok: true, worldId, artifactId: artifact.id,
    priceSparks, currency: "sparks", ccMoved: 0,
    heat, heatMax: HEAT_MAX,
    suspicion: heatState?.suspicion ?? null,
    heatNote: heat === null
      ? "no heat record supplied; none invented"
      : "AD-A27 crimeHeatState supplied by caller",
    settlement: "sparks-substrate-only-quote-here" };
}
