
using Concordia.Aura;
using NUnit.Framework;

namespace Concordia.Tests
{
    /// <summary>AN-F15: stagger presentation. EditMode proof-blocked-runner.</summary>
    public class StaggerPresentationTests
    {
        [Test]
        public void TierClips()
        {
            Assert.AreEqual("Hit_Reaction",
                StaggerPresentation.ClipFor("Flinch", 0f, "Neutral", false));
            Assert.AreEqual("Standing_React_Large_From_Front",
                StaggerPresentation.ClipFor("Rocked", 0f, "Neutral", false));
            Assert.IsNull(StaggerPresentation.ClipFor("Rocked", -90f, "Neutral", false));
            Assert.AreEqual("Getting_Up_From_Prone",
                StaggerPresentation.ClipFor("None", 0f, "Downed", true));
        }
    }
}
