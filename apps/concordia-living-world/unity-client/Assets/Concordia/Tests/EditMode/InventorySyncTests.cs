
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-G06 mirror. EditMode proof-blocked-runner.</summary>
    public class InventorySyncTests
    {
        [Test] public void IdempotentAndServerWins()
        {
            var s = new InventorySync("v1");
            Assert.AreEqual("applied", s.Apply("d1", "v1", "v2"));
            Assert.AreEqual("already", s.Apply("d1", "v1", "v2"));
            Assert.AreEqual("server-wins", s.Apply("d2", "v1", "v3"));
            Assert.AreEqual("v2", s.Version);
        }
    }
}
