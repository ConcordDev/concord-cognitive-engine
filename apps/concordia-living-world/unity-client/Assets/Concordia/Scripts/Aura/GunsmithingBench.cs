
namespace Concordia.Aura
{
    /// <summary>SY-G11 gunsmithing bench mirror (server wins;
    /// concordia-gunsmithing-bench.js). Real part slots from
    /// GunsmithingContracts; empty catalog = honest empty panel;
    /// assembled design is CI-08 labelled + licence-gated.
    /// cf.creative.gunsmithingBench OFF.</summary>
    public static class GunsmithingBench
    {
        public static readonly string[] RequiredSlots =
            { "Receiver", "Barrel", "ChamberCaliber", "Action", "Magazine" };
        public static bool PartUsable(double condition) => condition > 0;
    }
}
