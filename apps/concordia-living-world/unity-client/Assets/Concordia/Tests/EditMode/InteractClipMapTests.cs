using Concordia.Aura;
using NUnit.Framework;

namespace Concordia.Tests
{
    /// <summary>AN-F17: interact/pickup/talk mapped, repair + known
    /// gaps null and named. EditMode green proof-blocked-runner.</summary>
    public class InteractClipMapTests
    {
        [Test]
        public void CoreVerbs_Mapped()
        {
            Assert.AreEqual("Pointing_Gesture", InteractClipMap.ClipFor("interact"));
            Assert.AreEqual("Picking_Up", InteractClipMap.ClipFor("pickup"));
            Assert.AreEqual("Talking", InteractClipMap.ClipFor("talk"));
            Assert.AreEqual(19, InteractClipMap.MappedCount);
        }

        [Test]
        public void MissingVerbs_NullAndNamed()
        {
            foreach (var verb in new[] { "repair", "chopping", "hammering",
                         "sawing", "sweeping", "reading", "cooking", "eating" })
            {
                Assert.IsNull(InteractClipMap.ClipFor(verb), verb);
                Assert.IsTrue(InteractClipMap.IsMissing(verb), verb);
            }
            Assert.IsNull(InteractClipMap.ClipFor("nonexistent_verb"));
            Assert.IsFalse(InteractClipMap.IsMissing("pickup"));
        }
    }
}
