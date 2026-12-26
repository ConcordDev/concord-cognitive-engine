
namespace Concordia.Aura
{
    /// <summary>
    /// AN-F15 stagger/knockdown/get-up presentation. Tier names are
    /// ActorState.StaggerTier's; presentation reads, never decides.
    /// Mirror of scripts/concordia/stagger-presentation.mjs.
    /// Rocked left/back are named gaps (null). AN-F14 cross-lane;
    /// behind cf.anim.combat (default OFF); feel proof-blocked-editor.
    /// </summary>
    public static class StaggerPresentation
    {
        public static string ClipFor(string tier, float hitAngleDeg,
            string stance, bool gettingUp)
        {
            if (gettingUp)
                return stance == "Downed" ? "Getting_Up_From_Prone" : "Getting_Up";
            switch (tier)
            {
                case "Flinch": return "Hit_Reaction";
                case "Rocked":
                    var dir = DirectionalDodge.DirectionForAngle(hitAngleDeg);
                    if (dir == DodgeDirection.Forward)
                        return "Standing_React_Large_From_Front";
                    if (dir == DodgeDirection.Right)
                        return "Standing_React_Small_From_Right";
                    return null;
                case "Knockdown": return "Livershot_Knockdown";
                case "None": return stance == "Downed" ? "Prone_Idle" : null;
                default: return null;
            }
        }
    }
}
