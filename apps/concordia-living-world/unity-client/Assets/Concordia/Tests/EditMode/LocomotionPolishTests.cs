using Concordia.Aura;
using Concordia.GameplayCore.Movement;
using NUnit.Framework;
using UnityEngine;

namespace Concordia.Tests
{
    /// <summary>
    /// P0-13 acceptance, EditMode: the gait blend thresholds are
    /// 0 / 5.2 / 6.65 / 8.1, agree with LocomotionTuning's defaults, the
    /// midpoint blends exactly 0.5, and cf.anim.locomotionPolish gates
    /// Apply. NOTE: the flag ships default TRUE (pre-existing, both the
    /// C# registry and the server hello) — named here, not flipped;
    /// flipping it is an operator/founder call, and the hello override
    /// (CONCORDIA_FF_ANIM_LOCOMOTION_POLISH) is the kill-switch.
    /// Feel (does the blend look right in motion) is proof-blocked-editor.
    /// </summary>
    public class LocomotionPolishTests
    {
        [SetUp]
        public void SetUp() { ConcordiaFlags.ResetForTests(); }

        [TearDown]
        public void TearDown() { ConcordiaFlags.ResetForTests(); }

        [Test]
        public void ThresholdsAreTheAssertedContract()
        {
            Assert.AreEqual(0f, LocomotionPolish.IdleThreshold);
            Assert.AreEqual(5.2f, LocomotionPolish.WalkThreshold);
            Assert.AreEqual(6.65f, LocomotionPolish.BlendMidpoint);
            Assert.AreEqual(8.1f, LocomotionPolish.SprintThreshold);
            Assert.AreEqual(
                (LocomotionPolish.WalkThreshold + LocomotionPolish.SprintThreshold) / 2f,
                LocomotionPolish.BlendMidpoint, 0.0001f);
        }

        [Test]
        public void ThresholdsAgreeWithTuningDefaults()
        {
            var tuning = LocomotionTuning.Default;
            Assert.AreEqual(tuning.walkSpeed, LocomotionPolish.WalkThreshold);
            Assert.AreEqual(tuning.sprintSpeed, LocomotionPolish.SprintThreshold);
        }

        [Test]
        public void ClassifyBands()
        {
            Assert.AreEqual(LocomotionPolish.Gait.Idle, LocomotionPolish.Classify(0f));
            Assert.AreEqual(LocomotionPolish.Gait.Walk, LocomotionPolish.Classify(5.2f));
            Assert.AreEqual(LocomotionPolish.Gait.Run, LocomotionPolish.Classify(6.65f));
            Assert.AreEqual(LocomotionPolish.Gait.Sprint, LocomotionPolish.Classify(8.1f));
            Assert.AreEqual(LocomotionPolish.Gait.Sprint, LocomotionPolish.Classify(20f));
        }

        [Test]
        public void BlendWeightMidpointIsHalfAndClamps()
        {
            Assert.AreEqual(0f, LocomotionPolish.BlendWeight(5.2f), 0.0001f);
            Assert.AreEqual(0.5f, LocomotionPolish.BlendWeight(6.65f), 0.0001f);
            Assert.AreEqual(1f, LocomotionPolish.BlendWeight(8.1f), 0.0001f);
            Assert.AreEqual(0f, LocomotionPolish.BlendWeight(0f), 0.0001f);
            Assert.AreEqual(1f, LocomotionPolish.BlendWeight(99f), 0.0001f);
        }

        [Test]
        public void FlagDefaultTruePreExistingAndGateWorks()
        {
            Assert.True(LocomotionPolish.Enabled,
                "cf.anim.locomotionPolish ships default true (pre-existing); hello override is the kill-switch");
            ConcordiaFlags.SetLocal(ConcordiaFlags.LocomotionPolish, false);
            Assert.False(LocomotionPolish.Enabled);
            // Apply with no Animator is a no-op either way; never throws.
            Assert.DoesNotThrow(() =>
                LocomotionPolish.Apply(default(LocomotionSnapshot), null));
        }
    }
}
