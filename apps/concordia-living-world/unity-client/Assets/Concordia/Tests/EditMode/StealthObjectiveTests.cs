
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AD-A08 mirror. EditMode proof-blocked-runner.</summary>
    public class StealthObjectiveTests
    {
        [Test] public void Mirror()
        {

            Assert.IsTrue(StealthObjective.Passes(true, false));
            Assert.IsFalse(StealthObjective.Passes(true, true));
            Assert.IsFalse(StealthObjective.Passes(false, false));
        }
    }
}
