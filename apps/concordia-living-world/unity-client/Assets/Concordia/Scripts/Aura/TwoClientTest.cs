
namespace Concordia.Aura
{
    /// <summary>MU-M10 Two-client test, automated (REQ-4) mirror (server wins;
    /// concordia-two-client-test.js). cf.net.twoClientTest OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class TwoClientTest
    {
        public const string UnityLeg =
            "proof-blocked-runner (two Unity clients not run)";
        public static readonly string[] Steps =
            { "join", "aoi-presence", "chat", "party",
              "combat-ack", "resume" };
    }
}
