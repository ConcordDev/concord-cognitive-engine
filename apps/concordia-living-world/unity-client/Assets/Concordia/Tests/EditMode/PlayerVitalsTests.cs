
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-C16 mirror. EditMode proof-blocked-runner.</summary>
    public class PlayerVitalsTests
    {
        [Test] public void States_UnknownWhenMissing()
        {
            Assert.AreEqual("ok", PlayerVitals.HpState(80f, 100f));
            Assert.AreEqual("low", PlayerVitals.HpState(30f, 100f));
            Assert.AreEqual("dead", PlayerVitals.HpState(0f, 100f));
            Assert.AreEqual("unknown", PlayerVitals.HpState(float.NaN, 100f));
            Assert.AreEqual(-1f, PlayerVitals.Fraction(float.NaN, 100f), 1e-6f);
        }
    }
}
