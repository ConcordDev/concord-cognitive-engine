
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>WF-12 mirror. EditMode proof-blocked-runner.</summary>
    public class GateTransitionTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual(10, GateTransition.CanonWorldCount);
            Assert.IsFalse(GateTransition.SereAllowed(false));
            Assert.IsTrue(GateTransition.SereAllowed(true));
            Assert.AreEqual(0.5, GateTransition.StageFraction(2, 4), 1e-9);
        }
    }
}
