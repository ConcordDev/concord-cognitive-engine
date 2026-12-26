
namespace Concordia.Aura
{
    /// <summary>AU-03 accessibility + presentation pass mirror (server wins;
    /// concordia-accessibility-audit.js). cf.ui.accessibilityAudit OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class AccessibilityAudit
    {
        public const double ContrastMin = 4.5; // WCAG AA normal text
        public const string Presentation = "proof-blocked-editor checklist";
    }
}
