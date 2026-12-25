
namespace Concordia.Aura
{
    /// <summary>
    /// AN-F16 directional death presentation. Mirror of
    /// scripts/concordia/death-presentation.mjs: front death
    /// Falling_Back_Death is the only death clip in the manifest;
    /// other directions null (named gaps). Already-downed never
    /// re-triggers. AN-F14 cross-lane; behind cf.anim.combat
    /// (default OFF); feel proof-blocked-editor.
    /// </summary>
    public static class DeathPresentation
    {
        public static string ClipFor(bool dead, float hitAngleDeg, string stance)
        {
            if (!dead || stance == "Downed") return null;
            return DirectionalDodge.DirectionForAngle(hitAngleDeg)
                    == DodgeDirection.Forward
                ? "Falling_Back_Death" : null;
        }
    }
}
