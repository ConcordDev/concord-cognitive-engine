
namespace Concordia.Aura
{
    /// <summary>AD-A31 Skill sheet upgrade mirror (server wins;
    /// concordia-skill-sheet.js). cf.play.skillSheet OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class SkillSheet
    {

        // Level derives from exp (AD-A32 curve exp = C*(level-1)^2,
        // C default 2); stored level claims are never trusted.
        public static int LevelForExp(double exp, double c = 2)
        {
            if (exp <= 0) return 1;
            return (int)System.Math.Floor(1 + System.Math.Sqrt(exp / c));
        }
    }
}
