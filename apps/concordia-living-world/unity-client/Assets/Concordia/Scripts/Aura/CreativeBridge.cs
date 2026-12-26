
namespace Concordia.Aura
{
    /// <summary>CI-08 Creative bridge mirror (server wins;
    /// concordia-creative-bridge.js). Creative designs are labelled
    /// non-physics Concordia designs, licence-gated, never claim an
    /// engineering verdict; CK-SC-10 pending. Record-only.
    /// cf.creative.conkayBridge OFF.</summary>
    public static class CreativeBridge
    {
        public const string CreativeLabel = "non-physics Concordia design";
        public static bool LicenceGatePasses(string licence) =>
            !string.IsNullOrWhiteSpace(licence)
            && licence.ToLowerInvariant() != "none"
            && licence.ToLowerInvariant() != "unknown"
            && licence.ToLowerInvariant() != "unlicensed";
        public static bool LabelOk(string label) => label == CreativeLabel;
    }
}
