using Concordia.Aura;
using NUnit.Framework;

namespace Concordia.Tests
{
    /// <summary>AN-F07: swim phases; swim-forward clip honestly null.
    /// EditMode green proof-blocked-runner.</summary>
    public class SwimAnimStateTests
    {
        [Test]
        public void Phases()
        {
            Assert.AreEqual(SwimPhase.Dry, SwimAnimState.Resolve(false, false, 3f));
            Assert.AreEqual(SwimPhase.Treading, SwimAnimState.Resolve(true, false, 0f));
            Assert.AreEqual(SwimPhase.Swimming, SwimAnimState.Resolve(true, false, 2f));
            Assert.AreEqual(SwimPhase.ExitingToEdge, SwimAnimState.Resolve(true, true, 2f));
        }

        [Test]
        public void Clips_MissingForwardNamedNotSubstituted()
        {
            Assert.AreEqual("Treading_Water", SwimAnimState.ClipFor(SwimPhase.Treading));
            Assert.AreEqual("Swimming_To_Edge", SwimAnimState.ClipFor(SwimPhase.ExitingToEdge));
            Assert.IsNull(SwimAnimState.ClipFor(SwimPhase.Swimming));
            Assert.IsNull(SwimAnimState.SwimForwardClip);
            Assert.IsNull(SwimAnimState.ClipFor(SwimPhase.Dry));
        }
    }
}
