
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-G12 mirror. EditMode proof-blocked-runner.</summary>
    public class SpellcraftingDeskTests
    {
        [Test] public void RequiredAndCondition()
        {
            Assert.AreEqual(3, SpellcraftingDesk.RequiredSlots.Length);
            Assert.IsFalse(SpellcraftingDesk.ComponentUsable(0));
            Assert.IsTrue(SpellcraftingDesk.ComponentUsable(0.5));
        }
    }
}
