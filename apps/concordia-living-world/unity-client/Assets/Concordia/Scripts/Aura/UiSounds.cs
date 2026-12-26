
namespace Concordia.Aura
{
    /// <summary>AU-P05 UI sounds mirror (server wins;
    /// concordia-ui-sounds.js). cf.audio.uiSounds OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class UiSounds
    {

        public const string MissingNote =
            "no-ui-audio-assets-in-tree-honest-missing";
        public static bool KnownCue(string eventKind)
        {
            return eventKind != null && eventKind.StartsWith("ui:");
        }
        public static double Gain(bool flagOn, bool muted,
            double master, double ui)
        {
            return (!flagOn || muted) ? 0 : master * ui;
        }
    }
}
