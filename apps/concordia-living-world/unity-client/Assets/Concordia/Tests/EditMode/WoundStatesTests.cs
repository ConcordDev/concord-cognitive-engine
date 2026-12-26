
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>MA-03 mirror. EditMode proof-blocked-runner.</summary>
    public class WoundStatesTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual("critical", WoundStates.StateFor(10, 100));
            Assert.AreEqual("unhurt", WoundStates.StateFor(100, 100));
            Assert.IsFalse(WoundStates.GoreAllowed("hub", true, true, "full"));
            Assert.IsFalse(WoundStates.GoreAllowed("fantasy", true, true, null));
            Assert.IsTrue(WoundStates.GoreAllowed("fantasy", true, true, "full"));
        }
    }
}
