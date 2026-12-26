
using Concordia.Aura;
using NUnit.Framework;

namespace Concordia.Tests
{
    /// <summary>SY-C02: swing dedupe mirror. EditMode proof-blocked-runner.</summary>
    public class SwingHitRegistryTests
    {
        [Test]
        public void OneHitPerTargetPerSwing()
        {
            var reg = new SwingHitRegistry();
            Assert.IsTrue(reg.BeginSwing("s1", 1000));
            Assert.IsTrue(reg.BeginSwing("s1", 1000)); // idempotent
            Assert.IsNull(reg.RegisterHit("s1", "t1", 1010));
            Assert.AreEqual("duplicate-hit", reg.RegisterHit("s1", "t1", 1020));
            Assert.IsNull(reg.RegisterHit("s1", "t2", 1030));
            Assert.AreEqual("unknown-swing", reg.RegisterHit("nope", "t1", 1030));
            Assert.AreEqual("expired-swing", reg.RegisterHit("s1", "t3", 9999));
        }
    }
}
