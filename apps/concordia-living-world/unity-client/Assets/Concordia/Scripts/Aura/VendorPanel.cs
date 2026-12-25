using System;
using System.Text.RegularExpressions;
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
        /// <summary>Pass 3: panel visibility, toggled from
        /// ConcordiaSystemPanel buttons (code-only OnGUI; editor
        /// placement/look proof-blocked-editor).</summary>
        public bool Visible;
        string _npcId = "";
        string _itemId = "";
        string _quantity = "1";
        bool _busy;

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
            // Pass 4: typed panel ids are escaped both places — URL
            // segment percent-encoded, JSON body string-escaped.
            var body = "{\"itemId\":\""
                + ConcordiaSystemClient.Escape(itemId)
                + "\",\"quantity\":" + quantity + "}";
            var r = await ConcordRest.Post(
                "/api/npc-shop/" + Uri.EscapeDataString(npcId) + "/buy", body);
            var bal = Regex.Match(r.body ?? "",
                "\"newSparksBalance\"\\s*:\\s*(-?[0-9]+)");
            Status = r.status == 402
                ? "not enough Sparks"
                : (r.ok && !ConcordRest.SaysNotOk(r.body)
                    ? "bought " + itemId + (bal.Success
                        ? " · Sparks balance " + bal.Groups[1].Value : "")
                    : "buy failed: " + r);
            return r.status;
        }

        /// <summary>Pass 3 reachability: code-only OnGUI. Buttons call
        /// RefreshViaSystem/QuoteViaSystem (concordia:system) and Buy
        /// (existing Sparks REST route); Status + VendorLine render
        /// verbatim, refusal/offline named. Flag-off draws the honest
        /// disabled line and sends nothing.</summary>
        void OnGUI()
        {
            if (!Visible) return;
            float w = Mathf.Min(460f, Screen.width - 32f);
            var rect = new Rect(Screen.width - w - 16f, 16f, w, 240f);
            GUI.Box(rect, "Hub vendors (Sparks only)");
            GUILayout.BeginArea(new Rect(rect.x + 12f, rect.y + 28f,
                rect.width - 24f, rect.height - 40f));
            GUILayout.Label(Status);
            GUILayout.Label(ConcordiaSystemConsumers.VendorLine);
            if (!Enabled)
            {
                GUILayout.Label("vendors disabled (cf.econ.vendors off) — nothing sent");
                GUILayout.EndArea();
                return;
            }
            GUILayout.BeginHorizontal();
            GUILayout.Label("npc id");
            _npcId = GUILayout.TextField(_npcId, GUILayout.Width(140f));
            GUILayout.Label("item id");
            _itemId = GUILayout.TextField(_itemId, GUILayout.Width(140f));
            GUILayout.Label("qty");
            _quantity = GUILayout.TextField(_quantity, GUILayout.Width(40f));
            GUILayout.EndHorizontal();
            int qty;
            if (!int.TryParse(_quantity, out qty) || qty < 1) qty = 1;
            GUILayout.BeginHorizontal();
            if (GUILayout.Button("Refresh catalog") && !_busy)
            {
                _busy = true;
                _ = RefreshViaSystem().ContinueWith(_ => _busy = false);
            }
            if (GUILayout.Button("Quote") && !_busy)
            {
                _busy = true;
                _ = QuoteViaSystem(_npcId.Trim(), _itemId.Trim(), qty)
                    .ContinueWith(_ => _busy = false);
            }
            if (GUILayout.Button("Buy (Sparks)") && !_busy)
            {
                _busy = true;
                _ = Buy(_npcId.Trim(), _itemId.Trim(), qty)
                    .ContinueWith(_ => _busy = false);
            }
            GUILayout.EndHorizontal();
            GUILayout.EndArea();
        }
    }
}
