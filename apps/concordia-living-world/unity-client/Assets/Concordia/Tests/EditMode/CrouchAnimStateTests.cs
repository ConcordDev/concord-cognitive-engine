using Concordia.Aura;
using NUnit.Framework;

namespace Concordia.Tests
{
    /// <summary>AN-F06: crouch phases/clips/gates. EditMode green
    /// proof-blocked-runner; feel proof-blocked-editor.</summary>
    public class CrouchAnimStateTests
    {
        [Test]
        public void Phases()
        {
            Assert.AreEqual(CrouchPhase.Standing, CrouchAnimState.Resolve(false, true, false, 0f));
            Assert.AreEqual(CrouchPhase.Standing, CrouchAnimState.Resolve(true, false, false, 0f));
            Assert.AreEqual(CrouchPhase.Standing, CrouchAnimState.Resolve(true, true, true, 0f));
            Assert.AreEqual(CrouchPhase.CrouchIdle, CrouchAnimState.Resolve(true, true, false, 0f));
            Assert.AreEqual(CrouchPhase.CrouchWalk, CrouchAnimState.Resolve(true, true, false, 1.5f));
            Assert.AreEqual(CrouchPhase.SneakWalk, CrouchAnimState.Resolve(true, true, false, 3f));
        }

        [Test]
        public void Clips_AndProposalsLabelled()
        {
            Assert.AreEqual("Crouch_Idle", CrouchAnimState.ClipFor(CrouchPhase.CrouchIdle));
            Assert.AreEqual("Crouch_Walk_Forward", CrouchAnimState.ClipFor(CrouchPhase.CrouchWalk));
            Assert.AreEqual("Sneak_Walk", CrouchAnimState.ClipFor(CrouchPhase.SneakWalk));
            Assert.IsNull(CrouchAnimState.ClipFor(CrouchPhase.Standing));
            Assert.IsTrue(CrouchAnimState.HeightScaleProposal > 0f &&
                          CrouchAnimState.HeightScaleProposal < 1f);
            Assert.IsTrue(CrouchAnimState.SpeedScaleProposal > 0f &&
                          CrouchAnimState.SpeedScaleProposal < 1f);
        }
    }
}
