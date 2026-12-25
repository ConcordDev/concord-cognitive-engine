
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-G03 mirror. EditMode proof-blocked-runner.</summary>
    public class EquipmentSlotsTests
    {
        [Test] public void AliasesAndHandedness()
        {
            Assert.AreEqual("body", EquipmentSlots.ResolveSlot("chest"));
            Assert.IsNull(EquipmentSlots.ResolveSlot("__proto__"));
            Assert.IsFalse(EquipmentSlots.HandAllowed("main_hand", "left", true));
            Assert.IsTrue(EquipmentSlots.HandAllowed("off_hand", "left", true));
            Assert.IsFalse(EquipmentSlots.HandAllowed("main_hand", "either", false));
            Assert.IsTrue(EquipmentSlots.HandAllowed("chest", "either", false));
        }
    }
}
