
namespace Concordia.Aura
{
    /// <summary>SY-C10 poise accumulation mirror (server wins;
    /// concordia-poise.js over combat-impact BASE_POISE 13).
    /// Decay tuning-pending. cf.combat.poise default OFF.</summary>
    public sealed class PoiseModel
    {
        public const float BasePoise = 13f; // combat-impact.js BASE_POISE
        public const float DecayPerSecProposal = 4f; // tuning-pending
        public float Budget; public float Accumulated;
        public int StaggerCount;
        public PoiseModel(float budget) { Budget = budget > 0f ? budget : BasePoise; }
        public bool ApplyHit(float poiseDamage, float dtSecSinceLast)
        {
            if (poiseDamage < 0f) return false;
            if (dtSecSinceLast > 0f)
            {
                Accumulated -= DecayPerSecProposal * dtSecSinceLast;
                if (Accumulated < 0f) Accumulated = 0f;
            }
            Accumulated += poiseDamage;
            if (Accumulated >= Budget)
            { Accumulated = 0f; StaggerCount++; return true; }
            return false;
        }
    }
}
