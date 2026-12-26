
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>MU-02 mirror. EditMode proof-blocked-runner.</summary>
    public class AntiCheatBasicsTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual("log-only", AntiCheatBasics.DefaultMode);
            Assert.IsFalse(AntiCheatBasics.Enforces(true, false));
        }
    }
}
