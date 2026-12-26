
namespace Concordia.Aura
{
    /// <summary>AU-P12 Subtitles + text scale mirror (server wins;
    /// concordia-subtitles-text-scale.js). cf.audio.subtitles OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class SubtitlesTextScale
    {

        public const double TextScaleMin = 0.8;
        public const double TextScaleMax = 1.6;
        public static double ClampTextScale(double scale)
        {
            return System.Math.Min(TextScaleMax,
                System.Math.Max(TextScaleMin, scale));
        }
        public static long DurationMs(int textLength)
        {
            if (textLength <= 0) return 0;
            double raw = textLength / 17.0 * 1000;
            return (long)System.Math.Round(
                System.Math.Min(7000, System.Math.Max(1200, raw)));
        }
    }
}
