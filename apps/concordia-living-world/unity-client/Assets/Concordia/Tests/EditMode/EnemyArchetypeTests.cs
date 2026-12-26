
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-C22 mirror. EditMode proof-blocked-runner.</summary>
    public class EnemyArchetypeTests
    {
        [Test] public void MissingStatsStayTuningPending()
        {
            var a = new EnemyArchetype { Archetype = "wolf", Count = 3 };
            Assert.IsTrue(a.TuningPending);
            a.Hp = 40f; a.MaxHp = 40f; a.Level = 2f;
            Assert.IsFalse(a.TuningPending);
        }
    }
}
