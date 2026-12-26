
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>MU-01 mirror. EditMode proof-blocked-runner.</summary>
    public class LoadBotsTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual(500, LoadBots.MaxBots);
            Assert.IsTrue(LoadBots.Scope.Contains("never prod"));
        }
    }
}
