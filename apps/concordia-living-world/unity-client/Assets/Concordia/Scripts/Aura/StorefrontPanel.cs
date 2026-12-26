using System.Threading.Tasks;
using UnityEngine;

namespace Concordia.Aura
{
    /// <summary>
    /// CI-04 creator storefront panel (client half). Behind cf.econ.stores
    /// (default OFF): while off, nothing is fetched or sent and the panel
    /// reports the honest disabled state.
    ///
    /// Money is off: buying records a licence INTENT on the server and
    /// returns a royalty-cascade preview labelled estimate/record-only —
    /// no Concord Coin, fee, or payout moves, and this panel says so in
    /// its status line instead of implying a settled purchase. Price-0
    /// free listings record a free licence intent. Pass 2 system path
    /// (RecordIntentViaSystem) sends NO buyer identity: the gateway
    /// injects the authenticated user and the server looks the price
    /// up itself. The legacy REST Buy below still sends the caller's
    /// own id because that route requires it and enforces
    /// buyerId == session user server-side.
    /// Headless-authored; in-editor look/feel is proof-blocked-editor.
    /// </summary>
    public class StorefrontPanel : MonoBehaviour
    {
        public static bool Enabled => ConcordiaFlags.On(ConcordiaFlags.EconStores);

        /// <summary>Last server body verbatim ("" until a real response).</summary>
        public string LastBody { get; private set; } = "";

        public string Status { get; private set; } = "storefronts disabled (cf.econ.stores off)";

        /// <summary>Browse real listings from the creative marketplace.
        /// Empty result stays empty — no invented storefront inventory.</summary>
        public async Task<bool> Refresh(string creatorId)
        {
            if (!Enabled)
            {
                Status = "storefronts disabled (cf.econ.stores off)";
                LastBody = "";
                return false;
            }
            var path = "/api/creative-marketplace/artifacts?limit=50" +
                (string.IsNullOrEmpty(creatorId) ? "" : "&creatorId=" + creatorId);
            var r = await ConcordRest.Get(path);
            if (!r.ok || ConcordRest.SaysNotOk(r.body))
            {
                Status = "storefront unavailable: " + r;
                LastBody = "";
                return false;
            }
            LastBody = r.body;
            Status = "storefront loaded (money off: purchases record intent only)";
            return true;
        }

        /// <summary>Record a purchase intent for an artifact. Returns the
        /// server status; -1 when the flag is off and nothing was sent.
        /// The response body (LastBody) carries recordOnly + the labelled
        /// cascade estimate while money is off.</summary>
        public async Task<long> Buy(string artifactId, string buyerId)
        {
            if (!Enabled || string.IsNullOrEmpty(artifactId) || string.IsNullOrEmpty(buyerId))
                return -1;
            var body = "{\"buyerId\":\"" + buyerId + "\"}";
            var r = await ConcordRest.Post(
                "/api/creative-marketplace/artifacts/" + artifactId + "/purchase", body);
            LastBody = r.body;
            Status = r.body != null && r.body.Contains("\"recordOnly\":true")
                ? "intent recorded — no coin moved (money off)"
                : (r.ok && !ConcordRest.SaysNotOk(r.body) ? "purchase recorded" : "buy failed: " + r);
            return r.status;
        }

        /// <summary>Pass 2: listings via concordia:system
        /// creator-storefronts.list; response applied to
        /// LastBody/Status, refusal named.</summary>
        public async Task<bool> RefreshViaSystem(string creatorId)
        {
            var r = await ConcordiaSystemConsumers.RefreshStorefront(creatorId);
            LastBody = r.Ok ? r.Raw : "";
            Status = ConcordiaSystemConsumers.StorefrontLine;
            return r.Ok;
        }

        /// <summary>Pass 2: record-only intent via
        /// creator-storefronts.recordIntent. No buyer identity sent;
        /// money off, no coin moves; price-0 records free.</summary>
        public async Task<bool> RecordIntentViaSystem(string artifactId)
        {
            if (!Enabled || string.IsNullOrEmpty(artifactId))
            {
                Status = "storefronts disabled (cf.econ.stores off)";
                return false;
            }
            var r = await ConcordiaSystemConsumers.RecordStorefrontIntent(artifactId);
            LastBody = r.Raw;
            Status = ConcordiaSystemConsumers.StorefrontLine;
            return r.Ok;
        }
    }
}
