
namespace Concordia.Aura
{
    /// <summary>GATE-6 M6 gate (QA-6) headless half mirror (server wins;
    /// concordia-gate6-checklist.js). cf.net.gate6Checklist OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class Gate6Checklist
    {
        public const bool GatePassed = false; // headless half only
        public static readonly string[] Outstanding =
            { "unity-runner", "editmode-runner",
              "production-capacity", "ramaj-judgement" };
    }
}
