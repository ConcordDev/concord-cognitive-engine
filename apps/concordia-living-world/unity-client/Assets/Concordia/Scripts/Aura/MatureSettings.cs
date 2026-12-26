
namespace Concordia.Aura
{
    /// <summary>MA-01 mature settings mirror (server decides
    /// eligibility; concordia-mature.js). Default gore off (safest)
    /// until Q11; cf.mature default OFF. Client never infers age.</summary>
    public static class MatureSettings
    {
        public const string DefaultGore = "off"; // safest, Q11 pending
        public static string EffectiveGore(string storedGore,
            bool matureEligible, bool flagOn)
        {
            if (!matureEligible || !flagOn) return DefaultGore;
            return storedGore == "reduced" || storedGore == "full"
                ? storedGore : DefaultGore;
        }
    }
}
