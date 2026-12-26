
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-C34 mirror. EditMode proof-blocked-runner.</summary>
    public class WorldBossSpawnsTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual(2, WorldBossSpawns.RegistryBosses);
            Assert.IsFalse(ConcordiaFlags.On(ConcordiaFlags.PlayWorldBossSpawns));
        }
    }
}
