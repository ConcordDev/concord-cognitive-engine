
namespace Concordia.Aura
{
    /// <summary>MU-M06 Party invite mirror (server wins;
    /// concordia-party-invite.js). cf.social.partyInvite OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class PartyInvite
    {
        public const int MaxPartySize = 5; // tuning-pending
        public const long InviteTtlMs = 60000; // tuning-pending
        public static readonly string[] States =
            { "pending", "accepted", "declined", "expired", "cancelled" };
    }
}
