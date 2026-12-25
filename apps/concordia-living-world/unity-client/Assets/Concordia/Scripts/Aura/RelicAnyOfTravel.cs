
namespace Concordia.Aura
{
    /// <summary>AD-A07 relic/any_of/travel mirror (server wins;
    /// concordia-relic-anyof-travel.js). Server-authoritative:
    /// authored branches only, live world must match travel target,
    /// relic must be held in server inventory.
    /// cf.quest.relicAnyOfTravel OFF.</summary>
    public static class RelicAnyOfTravel
    {
        public static bool TravelComplete(string targetWorld,
            string liveWorldId) =>
            !string.IsNullOrEmpty(targetWorld) && targetWorld == liveWorldId;
        public static bool RelicHeld(int held, int required) =>
            held >= required && required > 0;
    }
}
