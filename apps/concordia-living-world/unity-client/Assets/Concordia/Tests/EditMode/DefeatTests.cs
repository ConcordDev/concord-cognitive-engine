
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AD-A13 mirror. EditMode proof-blocked-runner.</summary>
    public class DefeatTests
    {
        [Test] public void ClaimNeverDefeats_ServerDecides()
        {
            var d = new Defeat();
            d.Claim();
            Assert.AreEqual("defeat-pending", d.Phase);
            Assert.IsFalse(d.ServerConfirm(null, false));
            Assert.AreEqual("defeat-pending", d.Phase);
            Assert.IsFalse(d.ServerConfirm(12, false));
            Assert.AreEqual("alive", d.Phase);
            d.Claim();
            Assert.IsTrue(d.ServerConfirm(0, false));
            Assert.AreEqual("defeated", d.Phase);
        }
    }
}
