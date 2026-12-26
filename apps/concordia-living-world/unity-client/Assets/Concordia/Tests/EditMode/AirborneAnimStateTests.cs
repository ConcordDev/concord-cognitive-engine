using Concordia.Aura;
using NUnit.Framework;

namespace Concordia.Tests
{
    /// <summary>AN-F05: phase resolution + clip mapping + landing gate.
    /// EditMode green proof-blocked-runner; clip existence pinned
    /// headless against the Mixamo manifest.</summary>
    public class AirborneAnimStateTests
    {
        [Test]
        public void Phases_FromGroundedAndVerticalVelocity()
        {
            Assert.AreEqual(AirbornePhase.Grounded,
                AirborneAnimState.Resolve(true, 0f, 0f, 0f));
            Assert.AreEqual(AirbornePhase.Rising,
                AirborneAnimState.Resolve(false, 4f, 0f, 0f));
            Assert.AreEqual(AirbornePhase.Falling,
                AirborneAnimState.Resolve(false, -6f, 0f, 0f));
            Assert.AreEqual(AirbornePhase.Falling,
                AirborneAnimState.Resolve(false, 0.2f, 0f, 0f)); // apex reads as fall
            Assert.AreEqual(AirbornePhase.Landing,
                AirborneAnimState.Resolve(true, 0f, -8f, 0.3f));
            Assert.AreEqual(AirbornePhase.Grounded,
                AirborneAnimState.Resolve(true, 0f, -8f, 0f)); // timer done
            Assert.AreEqual(AirbornePhase.Grounded,
                AirborneAnimState.Resolve(true, 0f, -1f, 0.3f)); // curb step
        }

        [Test]
        public void Clips_AndLandingGate()
        {
            Assert.AreEqual("Jumping_Up", AirborneAnimState.ClipFor(AirbornePhase.Rising));
            Assert.AreEqual("Falling_Idle", AirborneAnimState.ClipFor(AirbornePhase.Falling));
            Assert.AreEqual("Falling_To_Landing", AirborneAnimState.ClipFor(AirbornePhase.Landing));
            Assert.IsNull(AirborneAnimState.ClipFor(AirbornePhase.Grounded));
            Assert.IsTrue(AirborneAnimState.ShouldStartLanding(false, true, -8f));
            Assert.IsFalse(AirborneAnimState.ShouldStartLanding(true, true, -8f));
            Assert.IsFalse(AirborneAnimState.ShouldStartLanding(false, true, -2f));
            Assert.IsFalse(AirborneAnimState.ShouldStartLanding(false, false, -8f));
        }
    }
}
