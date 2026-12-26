
namespace Concordia.Aura
{
    /// <summary>SY-C22 archetype registry shape mirror (server derives;
    /// concordia-archetypes.js). Stats only from real rows; absent
    /// stays tuning-pending, never invented.
    /// cf.combat.archetypes default OFF.</summary>
    public sealed class EnemyArchetype
    {
        public string Archetype; public int Count;
        public float? Hp; public float? MaxHp; public float? Level;
        public bool TuningPending
        { get { return !Hp.HasValue || !MaxHp.HasValue || !Level.HasValue; } }
    }
}
