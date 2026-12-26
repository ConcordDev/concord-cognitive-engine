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
    /// free listings record a free licence intent. The buyer is always
    /// the signed-in user: the server enforces buyerId == session user,
    /// and this client never sends someone else's id (it sends none —
    /// the route derives it; see routes/creative-marketplace.js).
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
    }
}
