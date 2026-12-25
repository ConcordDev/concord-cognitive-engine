
namespace Concordia.Aura
{
    /// <summary>SY-C37 spellcasting mirror (server wins;
    /// concordia-spellcasting.js). Costs from content/skills.json
    /// resource_bar/bar_cost rows; unknown spell casts nothing.
    /// cf.combat.spellcasting OFF.</summary>
    public static class Spellcasting
    {
        public static bool CanCast(double poolValue, double cost,
            long cooldownUntilMs, long nowMs) =>
            poolValue >= cost && nowMs >= cooldownUntilMs;
    }
}
