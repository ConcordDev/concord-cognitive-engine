
namespace Concordia.Aura
{
    /// <summary>MA-06 corpses mirror (server wins;
    /// concordia-corpses.js). No-gore fade default; corpse
    /// presentation only under full mature stack + explicit gore
    /// setting; Court/Hub always suppressed. cf.mature.corpses OFF.</summary>
    public static class Corpses
    {
        public static string Presentation(string zone, bool corpsesFlagOn,
            bool matureFlagOn, bool eligible, string gore)
        {
            if (zone == "court" || zone == "hub") return "fade";
            if (!corpsesFlagOn || !matureFlagOn || !eligible) return "fade";
            return (gore == "reduced" || gore == "full") ? "corpse" : "fade";
        }
    }
}
