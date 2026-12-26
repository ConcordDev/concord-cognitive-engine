
namespace Concordia.Aura
{
    /// <summary>SY-G07 loot pickup mirror (server wins;
    /// concordia-loot-pickup.js). Claim is atomic + idempotent;
    /// owner window and radius are tuning-pending proposals;
    /// inventory-full leaves the drop unclaimed. cf.loot.pickup OFF.</summary>
    public static class LootPickup
    {
        public const float RadiusMProposal = 3f;          // tuning-pending
        public const long OwnerWindowMsProposal = 60000;  // tuning-pending
        public static bool InRange(double px, double pz, double dx, double dz)
        {
            double ox = px - dx, oz = pz - dz;
            return System.Math.Sqrt(ox * ox + oz * oz) <= RadiusMProposal;
        }
        public static bool OwnerWindowBlocks(string ownerId, string userId,
            long ageMs) =>
            !string.IsNullOrEmpty(ownerId) && ownerId != userId
            && ageMs < OwnerWindowMsProposal;
    }
}
