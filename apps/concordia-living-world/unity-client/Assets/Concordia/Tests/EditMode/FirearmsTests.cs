
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-C36 mirror. EditMode proof-blocked-runner.</summary>
    public class FirearmsTests
    {
        [Test] public void AmmoState()
        {
            Assert.IsFalse(Firearms.CanFire(0, -1, 0));
            Assert.IsFalse(Firearms.CanFire(2, 1500, 100));
            Assert.IsTrue(Firearms.CanFire(2, 1500, 1500));
            Assert.AreEqual(2, Firearms.ReloadMove(2, 0, 3));
            Assert.AreEqual(0, Firearms.ReloadMove(2, 2, 3));
        }
    }
}
