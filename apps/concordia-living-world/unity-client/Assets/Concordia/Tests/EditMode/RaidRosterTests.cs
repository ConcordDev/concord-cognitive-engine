
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CP-12 mirror. EditMode proof-blocked-runner.</summary>
    public class RaidRosterTests
    {
        [Test] public void Mirror()
        {
            Assert.That(RaidRoster.AuthoredRaids, Is.EqualTo(2));
        }
    }
}
