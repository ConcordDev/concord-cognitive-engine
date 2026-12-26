
namespace Concordia.Aura
{
    /// <summary>SY-C20 stable hostile id shape mirror (server derives;
    /// concordia-hostile-id.js SHA-256 over world/spawn/archetype).
    /// Client validates shape only, never derives its own id.
    /// Play proof labelled. cf.combat.stableHostileIds OFF.</summary>
    public static class HostileId
    {
        public const string Prefix = "hostile:";
        public static bool IsHostileId(string id)
        {
            if (id == null || !id.StartsWith(Prefix)) return false;
            string hex = id.Substring(Prefix.Length);
            if (hex.Length != 24) return false;
            foreach (char c in hex)
                if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f')))
                    return false;
            return true;
        }
    }
}
