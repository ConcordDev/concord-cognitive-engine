
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-C17 mirror. EditMode proof-blocked-runner.</summary>
    public class DeathRespawnTests
    {
        [Test] public void ServerConfirmedOnly()
        {
            Assert.IsFalse(DeathRespawn.CanRespawn(false, false));
            Assert.IsTrue(DeathRespawn.CanRespawn(true, true));
            Assert.AreEqual(0, DeathRespawn.SparksCharged);
        }
    }
}
