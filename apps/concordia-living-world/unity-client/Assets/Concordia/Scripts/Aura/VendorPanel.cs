using System.Threading.Tasks;
using UnityEngine;

namespace Concordia.Aura
{
    /// <summary>
    /// CI-03 hub NPC vendor panel (client half). Behind cf.econ.vendors
    /// (default OFF): while off, Refresh/Buy are no-ops and the panel
    /// reports the honest disabled state — no invented inventory, ever.
    /// The catalog is the server's real NPC_SHOPS records via
    /// GET /api/npc-shop/catalog; buying posts to the existing Sparks-only
    /// buy route and surfaces its real result, including
    /// 402 insufficient_sparks. CC is never offered here (CI-01:
    /// npc_vendor provenance settles in Sparks).
    /// Headless-authored; in-editor look/feel is proof-blocked-editor.
    /// </summary>
    public class VendorPanel : MonoBehaviour
    {
        public static bool Enabled => ConcordiaFlags.On(ConcordiaFlags.EconVendors);

        /// <summary>Last catalog body verbatim from the server ("" until a
        /// successful refresh; never fabricated).</summary>
        public string CatalogJson { get; private set; } = "";

        /// <summary>Honest status line for the HUD: disabled / empty /
        /// loaded / the server's own failure reason.</summary>
        public string Status { get; private set; } = "vendors disabled (cf.econ.vendors off)";

        public async Task<bool> Refresh()
        {
            if (!Enabled)
            {
                Status = "vendors disabled (cf.econ.vendors off)";
                CatalogJson = "";
                return false;
            }
            var r = await ConcordRest.Get("/api/npc-shop/catalog");
            if (!r.ok || ConcordRest.SaysNotOk(r.body))
            {
                Status = "vendor catalog unavailable: " + r;
                CatalogJson = "";
                return false;
            }
            CatalogJson = r.body;
            Status = CatalogJson.Contains("\"vendors\":[]")
                ? "no vendors here yet"
                : "vendors loaded";
            return true;
        }

        /// <summary>Pass 2: catalog via concordia:system hub-vendors
        /// op; response applied to CatalogJson/Status. Refusal and
        /// flag_off surface by name; nothing invented.</summary>
        public async Task<bool> RefreshViaSystem()
        {
            var r = await ConcordiaSystemConsumers.RefreshVendor();
            CatalogJson = r.Ok ? r.Raw : "";
            Status = ConcordiaSystemConsumers.VendorLine;
            return r.Ok;
        }

        /// <summary>Pass 2: server quote via hub-vendors.quote
        /// (moves nothing; Buy below is the Sparks debit).</summary>
        public async Task<bool> QuoteViaSystem(string npcId, string itemId, int quantity)
        {
            var r = await ConcordiaSystemConsumers.VendorQuote(npcId, itemId, quantity);
            Status = ConcordiaSystemConsumers.VendorLine;
            return r.Ok;
        }

        /// <summary>Buy via the existing Sparks-only route. Returns the
        /// server's status (200 bought, 402 insufficient_sparks, …);
        /// -1 when the flag is off and nothing was sent.</summary>
        public async Task<long> Buy(string npcId, string itemId, int quantity)
        {
            if (!Enabled || string.IsNullOrEmpty(npcId) || string.IsNullOrEmpty(itemId) || quantity < 1)
                return -1;
            var body = "{\"itemId\":\"" + itemId + "\",\"quantity\":" + quantity + "}";
            var r = await ConcordRest.Post("/api/npc-shop/" + npcId + "/buy", body);
            Status = r.status == 402
                ? "not enough Sparks"
                : (r.ok && !ConcordRest.SaysNotOk(r.body) ? "bought " + itemId : "buy failed: " + r);
            return r.status;
        }
    }
}
