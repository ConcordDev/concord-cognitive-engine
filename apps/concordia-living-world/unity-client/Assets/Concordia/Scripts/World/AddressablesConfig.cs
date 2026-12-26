using System;
using Concordia.Aura;

namespace Concordia.World
{
    /// <summary>
    /// WF-04 Addressables remote-catalog config (store-agnostic).
    /// Q2 (asset store home) is undecided, so no store URL is baked in:
    /// the base comes from runtime config (CONCORD_UNITY_CONFIG
    /// "assetBaseUrl" via ConcordReadConfig on WebGL, or an operator
    /// override). Behind cf.world.addressables (default OFF): flag off
    /// or no/invalid base = legacy BuildAssets local path, unchanged.
    /// Catalog generation: scripts/concordia/addressables-catalog.mjs
    /// (blocked_pending excluded, in_game_only marked non-tradeable).
    /// Loading a tile group from the catalog + cache proof is
    /// proof-blocked-runner (needs Addressables package + store).
    /// </summary>
    public static class AddressablesConfig
    {
        /// <summary>Validated base URL with trailing slash, or null when
        /// the flag is off or the configured base is absent/invalid
        /// (non-http(s), credentials, query, or fragment are refused —
        /// same validation as the PF-10 build-base resolver).</summary>
        public static string ResolveBaseUrl(string configured)
        {
            if (!ConcordiaFlags.On(ConcordiaFlags.WorldAddressables)) return null;
            if (string.IsNullOrWhiteSpace(configured)) return null;
            if (!Uri.TryCreate(configured.Trim(), UriKind.Absolute, out var uri)) return null;
            if (uri.Scheme != Uri.UriSchemeHttps && uri.Scheme != Uri.UriSchemeHttp) return null;
            if (!string.IsNullOrEmpty(uri.UserInfo) || !string.IsNullOrEmpty(uri.Query)
                || !string.IsNullOrEmpty(uri.Fragment)) return null;
            string s = uri.ToString();
            return s.EndsWith("/") ? s : s + "/";
        }

        /// <summary>Entry URL for a catalog address, or null to fall back
        /// to the legacy local path. Address segments are escaped; the
        /// content sha256 in the catalog is the cache key.</summary>
        public static string EntryUrl(string configuredBase, string address)
        {
            string baseUrl = ResolveBaseUrl(configuredBase);
            if (baseUrl == null || string.IsNullOrEmpty(address)) return null;
            var parts = address.Split('/');
            for (int i = 0; i < parts.Length; i++) parts[i] = Uri.EscapeDataString(parts[i]);
            return baseUrl + string.Join("/", parts);
        }
    }
}
