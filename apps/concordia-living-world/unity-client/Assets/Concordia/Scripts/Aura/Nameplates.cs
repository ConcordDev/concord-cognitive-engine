
namespace Concordia.Aura
{
    /// <summary>MU-M03 Nameplates + report/block menu mirror (server wins;
    /// concordia-nameplates.js). cf.ui.nameplates OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class Nameplates
    {
        public static readonly string[] MenuActions =
            { "report", "block", "mute" };
        public static string PlateName(string displayName) =>
            string.IsNullOrEmpty(displayName) ? null : displayName;
    }
}
