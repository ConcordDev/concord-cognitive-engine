
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-G07 mirror. EditMode proof-blocked-runner.</summary>
    public class LootPickupTests
    {
        [Test] public void RangeAndOwnerWindow()
        {
            Assert.IsTrue(LootPickup.InRange(101, 100, 100, 100));
            Assert.IsFalse(LootPickup.InRange(200, 100, 100, 100));
            Assert.IsTrue(LootPickup.OwnerWindowBlocks("owner", "other", 1000));
            Assert.IsFalse(LootPickup.OwnerWindowBlocks("owner", "other", 60001));
            Assert.IsFalse(LootPickup.OwnerWindowBlocks("owner", "owner", 1000));
        }
    }
}
