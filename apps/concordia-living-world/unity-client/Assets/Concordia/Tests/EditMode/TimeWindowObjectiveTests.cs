
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AD-A09 mirror. EditMode proof-blocked-runner.</summary>
    public class TimeWindowObjectiveTests
    {
        [Test] public void Mirror()
        {

            Assert.IsTrue(TimeWindowObjective.PhaseIn(0.95, 0.9, 0.1));
            Assert.IsFalse(TimeWindowObjective.PhaseIn(0.5, 0.9, 0.1));
        }
    }
}
