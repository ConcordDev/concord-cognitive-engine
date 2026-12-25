
using Concordia.Aura;
using NUnit.Framework;

namespace Concordia.Tests
{
    /// <summary>AN-F19: NPC job clips. EditMode proof-blocked-runner.</summary>
    public class NpcJobClipsTests
    {
        [Test]
        public void MappedAndGapJobs()
        {
            Assert.AreEqual("Watering", NpcJobClips.ClipFor("farmer", "work"));
            Assert.AreEqual("Fishing_Idle", NpcJobClips.ClipFor("fisher", "idle"));
            Assert.IsNull(NpcJobClips.ClipFor("woodcutter", "work"));
            Assert.IsNull(NpcJobClips.ClipFor("astronaut", "work"));
        }
    }
}
