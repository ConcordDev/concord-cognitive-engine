
namespace Concordia.Aura
{
    /// <summary>CI-07 Spell-book DTU publish/sell/use mirror (server wins;
    /// concordia-spellbook-dtu.js). cf.economy.spellbookDtu OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class SpellbookDtu
    {

        public const long SellMoneyMoved = 0;
        public static bool CanUse(string ownerId, string userId,
            bool spellKnown)
        {
            return ownerId != null && ownerId == userId && spellKnown;
        }
    }
}
