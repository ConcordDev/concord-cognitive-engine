
namespace Concordia.Aura
{
    /// <summary>CP-09 Hero archetypes + KayKit undead mirror (server wins;
    /// concordia-hero-archetypes.js). cf.content.heroArchetypes OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class HeroArchetypes
    {

        public static bool IsUndead(string name)
        {
            if (name == null) return false;
            string n = name.ToLowerInvariant();
            return n.Contains("zombie") || n.Contains("skeleton")
                || n.Contains("undead") || n.Contains("ghoul");
        }
    }
}
