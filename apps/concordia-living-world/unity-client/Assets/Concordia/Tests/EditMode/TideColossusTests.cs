
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-C33 mirror. EditMode proof-blocked-runner.</summary>
    public class TideColossusTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual(6000, TideColossus.BaseHp);
            Assert.IsNull(TideColossus.HomeLand);
            Assert.IsFalse(ConcordiaFlags.On(ConcordiaFlags.CombatTideColossus));
        }
    }
}
