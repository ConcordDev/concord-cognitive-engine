
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AU-01 mirror. EditMode proof-blocked-runner.</summary>
    public class MusicSourcingTests
    {
        [Test] public void Mirror()
        {
            Assert.IsFalse(MusicSourcing.Q20Decided);
            Assert.AreEqual(0, MusicSourcing.Downloads);
        }
    }
}
