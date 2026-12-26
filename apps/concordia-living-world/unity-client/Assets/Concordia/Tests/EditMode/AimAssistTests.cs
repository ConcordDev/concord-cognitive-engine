
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-C13 mirror. EditMode proof-blocked-runner.</summary>
    public class AimAssistTests
    {
        [Test] public void Falloff_Disable_ZeroOutsideCone()
        {
            Assert.AreEqual(0f, AimAssist.CorrectionDeg(6f, 10f, false, 1f), 1e-6f);
            Assert.AreEqual(0f, AimAssist.CorrectionDeg(12f, 10f, true, 1f), 1e-6f);
            float near = AimAssist.CorrectionDeg(6f, 10f, true, 1f);
            float far = AimAssist.CorrectionDeg(6f, 50f, true, 1f);
            Assert.IsTrue(near < 0f); // toward target
            Assert.IsTrue(System.Math.Abs(far) < System.Math.Abs(near));
        }
    }
}
