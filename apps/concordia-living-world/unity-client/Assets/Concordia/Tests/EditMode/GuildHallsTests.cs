
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CI-10 mirror. EditMode proof-blocked-runner.</summary>
    public class GuildHallsTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual(0, GuildHalls.RentCc);
            Assert.IsTrue(GuildHalls.MoneyOff);
        }
    }
}
