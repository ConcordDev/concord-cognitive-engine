
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AD-A25 mirror. EditMode proof-blocked-runner.</summary>
    public class StandingPanelTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual("neutral", StandingPanel.TierFor(null));
            Assert.AreEqual("exalted", StandingPanel.TierFor(80));
            Assert.AreEqual("hated", StandingPanel.TierFor(-90));
        }
    }
}
