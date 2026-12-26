
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-C05 mirror. EditMode proof-blocked-runner.</summary>
    public class WeaponSwitchTests
    {
        [Test] public void SwitchCompletes_CancelKeepsOld()
        {
            var w = new WeaponSwitch("sword-1");
            Assert.IsTrue(w.Begin("axe-2", 1000f));
            Assert.IsFalse(w.Begin("dagger-3", 1100f)); // in progress
            Assert.IsFalse(w.Tick(1200f));
            Assert.IsTrue(w.Tick(1450f));
            Assert.AreEqual("axe-2", w.EquippedId);
            Assert.IsTrue(w.Begin("sword-1", 2000f));
            w.Cancel();
            Assert.AreEqual("axe-2", w.EquippedId);
        }
    }
}
