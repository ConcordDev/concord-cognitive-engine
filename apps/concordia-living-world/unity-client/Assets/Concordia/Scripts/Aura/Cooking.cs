
namespace Concordia.Aura
{
    /// <summary>SY-G14 cooking mirror (server wins;
    /// concordia-cooking.js). A recipe is cooking only when its data
    /// says so; buffs only from authored effects, absent = none
    /// invented. cf.gear.cooking OFF.</summary>
    public static class Cooking
    {
        public static bool IsCooking(string outputType, bool hasEffects) =>
            outputType == "consumable" || outputType == "food" || hasEffects;
        public static bool ValidEffect(string effectId, double magnitude,
            double durationMs) =>
            !string.IsNullOrEmpty(effectId)
            && !double.IsNaN(magnitude) && durationMs > 0;
    }
}
