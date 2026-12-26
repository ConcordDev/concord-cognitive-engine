
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>MU-M09 mirror. EditMode proof-blocked-runner.</summary>
    public class PresenceVisibilityTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual("away", PresenceVisibility.State(false, 999999));
            Assert.AreEqual("online", PresenceVisibility.State(false, 1));
        }
    }
}
