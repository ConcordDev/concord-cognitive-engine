
using Concordia.Aura;
using NUnit.Framework;

namespace Concordia.Tests
{
    /// <summary>AN-F16: directional death. EditMode proof-blocked-runner.</summary>
    public class DeathPresentationTests
    {
        [Test]
        public void FrontOnly_AndGuards()
        {
            Assert.AreEqual("Falling_Back_Death",
                DeathPresentation.ClipFor(true, 0f, "Neutral"));
            Assert.IsNull(DeathPresentation.ClipFor(true, 180f, "Neutral"));
            Assert.IsNull(DeathPresentation.ClipFor(true, 0f, "Downed"));
            Assert.IsNull(DeathPresentation.ClipFor(false, 0f, "Neutral"));
        }
    }
}
