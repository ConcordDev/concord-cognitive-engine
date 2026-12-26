
using Concordia.Aura;
using NUnit.Framework;

namespace Concordia.Tests
{
    /// <summary>AN-F13: guard/parry pose. EditMode proof-blocked-runner.</summary>
    public class GuardParryPresentationTests
    {
        [Test]
        public void ClipsAndGaps()
        {
            Assert.AreEqual("Sword_And_Shield_Block_Idle",
                GuardParryPresentation.ClipFor("Guarding", null, true));
            Assert.AreEqual("Sword_And_Shield_Impact",
                GuardParryPresentation.ClipFor("Guarding", "Blocked", true));
            Assert.IsNull(GuardParryPresentation.ClipFor("Guarding", "Parried", true));
            Assert.IsNull(GuardParryPresentation.ClipFor("Neutral", null, false));
        }
    }
}
