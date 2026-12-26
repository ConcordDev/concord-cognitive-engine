
namespace Concordia.Aura
{
    /// <summary>CP-INT-02 Room props dressing (S10) mirror (server wins;
    /// concordia-room-props.js). cf.content.roomProps OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class RoomProps
    {

        public const string Rule = "furniture token == stem token, furniture/props family, sorted-stem first match";
        public const string BlockedLicence = "blocked_pending"; // excluded, never assigned
        public const string Claim = "assignment data; not a placed scene";

    }
}
