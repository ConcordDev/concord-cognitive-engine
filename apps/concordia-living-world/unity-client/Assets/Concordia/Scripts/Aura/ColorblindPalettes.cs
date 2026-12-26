
namespace Concordia.Aura
{
    /// <summary>AU-P13 colorblind palettes mirror (server wins;
    /// concordia-colorblind-palettes.js). Okabe-Ito data; WCAG
    /// contrast computed; palette choice only, no medical claim;
    /// SY-C24 labelled. cf.ui.colorblindPalettes OFF.</summary>
    public static class ColorblindPalettes
    {
        public const string HostileOkabeIto = "#D55E00";   // vermillion
        public const string FriendlyOkabeIto = "#009E73";  // bluish green
        public static double ContrastRatio(double lumA, double lumB)
        {
            double hi = System.Math.Max(lumA, lumB);
            double lo = System.Math.Min(lumA, lumB);
            return (hi + 0.05) / (lo + 0.05);
        }
    }
}
