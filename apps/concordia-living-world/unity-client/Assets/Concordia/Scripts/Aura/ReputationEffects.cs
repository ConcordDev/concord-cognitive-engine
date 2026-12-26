
namespace Concordia.Aura
{
    /// <summary>AD-A26 Reputation effects mirror (server wins;
    /// concordia-reputation-effects.js). cf.standing.effects OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class ReputationEffects
    {

        public static double? PriceModifier(string tier)
        {
            switch (tier)
            {
                case "hated": return null;
                case "hostile": return 1.25;
                case "friendly": return 0.95;
                case "honored": return 0.90;
                case "exalted": return 0.85;
                default: return 1.0;
            }
        }
    }
}
