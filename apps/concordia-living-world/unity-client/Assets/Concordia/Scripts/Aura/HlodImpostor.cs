
namespace Concordia.Aura
{
    /// <summary>WF-06 HLOD + impostor bake mirror (server wins;
    /// concordia-hlod-impostor.js). cf.world.hlodImpostor OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class HlodImpostor
    {

        public const string Bake = "proof-blocked-editor";
        public static bool IsImpostorFamily(string family) =>
            family == "freepacks/nature" || family == "models/organic";
        public const string BlockedLicence = "blocked_pending"; // excluded from bake jobs

    }
}
