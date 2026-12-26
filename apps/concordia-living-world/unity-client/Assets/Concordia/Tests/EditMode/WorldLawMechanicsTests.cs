
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-08 mirror. EditMode proof-blocked-runner.</summary>
    public class WorldLawMechanicsTests
    {
        [Test] public void Mirror()
        {
            Assert.IsFalse(WorldLawMechanics.Q12aDecided);
            Assert.IsFalse(WorldLawMechanics.MechanicsActiveByDefault);
        }
    }
}
