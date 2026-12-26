
namespace Concordia.Aura
{
    /// <summary>MU-M08 Party dungeon mirror (server wins;
    /// concordia-party-dungeon.js). cf.social.partyDungeon OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class PartyDungeon
    {
        public const string EncounterId = "hollow_warden"; // SY-C32
        public const int CcMoved = 0; // money off; loot not minted here
        public static bool LockedOut(long untilMs, long nowMs) =>
            untilMs > nowMs;
    }
}
