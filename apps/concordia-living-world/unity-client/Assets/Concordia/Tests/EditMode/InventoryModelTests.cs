
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-G01 mirror. EditMode proof-blocked-runner.</summary>
    public class InventoryModelTests
    {
        [Test] public void StacksByQuality_AndRefusesWhenFull()
        {
            var inv = new InventoryModel();
            Assert.IsTrue(inv.Add("wood", 3, 50));
            Assert.IsTrue(inv.Add("wood", 2, 50));
            Assert.AreEqual(1, inv.Rows.Count);
            Assert.AreEqual(5, inv.Rows[0].Quantity);
            Assert.IsTrue(inv.Add("wood", 1, 90));
            Assert.AreEqual(2, inv.Rows.Count);
            for (int i = 0; i < 22; i++) Assert.IsTrue(inv.Add("TEST-" + i, 1, 50));
            Assert.IsFalse(inv.Add("TEST-new", 1, 50));
            Assert.IsTrue(inv.Add("wood", 1, 50)); // stacking exempt
        }
    }
}
