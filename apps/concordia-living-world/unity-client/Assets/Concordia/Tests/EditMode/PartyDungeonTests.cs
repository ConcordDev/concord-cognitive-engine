
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>MU-M08 mirror. EditMode proof-blocked-runner.</summary>
    public class PartyDungeonTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual("hollow_warden", PartyDungeon.EncounterId);
            Assert.IsTrue(PartyDungeon.LockedOut(10, 5));
        }
    }
}
