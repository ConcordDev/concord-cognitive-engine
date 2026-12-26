
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AD-A29 mirror. EditMode proof-blocked-runner.</summary>
    public class DungeonHoldTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual("holding", DungeonHold.Holding);
        }
    }
}
