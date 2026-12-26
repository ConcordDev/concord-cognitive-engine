
namespace Concordia.Aura
{
    /// <summary>CI-11 Lens districts + portals mirror (server wins;
    /// concordia-lens-districts.js). cf.economy.lensDistricts OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class LensDistricts
    {

        public static bool TransitionAllowed(bool portalExists,
            int skillLevel, int requiredSkillLevel)
        {
            return portalExists && skillLevel >= requiredSkillLevel;
        }
    }
}
