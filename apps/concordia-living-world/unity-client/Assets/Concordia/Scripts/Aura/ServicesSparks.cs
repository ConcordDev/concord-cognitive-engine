
namespace Concordia.Aura
{
    /// <summary>CI-15 Services/repair/rewards to Sparks mirror (server wins;
    /// concordia-services-sparks.js). cf.economy.servicesSparks OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class ServicesSparks
    {

        public static bool RewardIsSparks(string origin)
        {
            return origin == "gameplay" || origin == "quest_reward"
                || origin == "npc_vendor" || origin == "game_made_item";
        }
        public static bool CcTerritory(string origin)
        {
            return origin == "user_dtu_sale"
                || origin == "creator_storefront";
        }
    }
}
