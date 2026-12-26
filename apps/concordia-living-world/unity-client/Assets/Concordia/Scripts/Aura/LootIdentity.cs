
namespace Concordia.Aura
{
    /// <summary>SY-09 loot identity mirror (server wins;
    /// concordia-loot-identity.js). A creature kill carries the SY-C20
    /// stable hostile id into the NPC death path; missing spawn
    /// identity is refused, never a random per-kill id.
    /// cf.loot.identity OFF.</summary>
    public static class LootIdentity
    {
        public static bool IsHostileId(string id)
        {
            if (string.IsNullOrEmpty(id) || !id.StartsWith("hostile:"))
                return false;
            string hex = id.Substring(8);
            if (hex.Length != 24) return false;
            foreach (char c in hex)
                if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f')))
                    return false;
            return true;
        }
    }
}
