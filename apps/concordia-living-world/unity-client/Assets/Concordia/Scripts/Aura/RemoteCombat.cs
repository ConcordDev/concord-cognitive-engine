
namespace Concordia.Aura
{
    /// <summary>MU-M04 Remote combat presentation mirror (server wins;
    /// concordia-remote-combat.js). cf.combat.remotePresentation OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class RemoteCombat
    {
        public static readonly string[] Kinds = { "swing", "hit", "down" };
        // Ack is recorded client-side only; never applies damage (P0-14).
        public const bool AckAppliesDamage = false;
    }
}
