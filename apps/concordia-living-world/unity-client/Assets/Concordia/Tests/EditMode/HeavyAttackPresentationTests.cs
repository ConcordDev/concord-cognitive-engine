
using Concordia.Aura;
using NUnit.Framework;

namespace Concordia.Tests
{
    /// <summary>AN-F11: heavy presentation. EditMode proof-blocked-runner.</summary>
    public class HeavyAttackPresentationTests
    {
        [Test]
        public void ClipsAndConstants()
        {
            Assert.AreEqual("Great_Sword_Slash", HeavyAttackPresentation.ClipFor("Sword", true));
            Assert.IsNull(HeavyAttackPresentation.ClipFor("Karate", true));
            Assert.AreEqual(1.28f, HeavyAttackPresentation.DurationScale(true), 1e-6f);
            Assert.AreEqual(0.05f, HeavyAttackPresentation.ShakeBase(true, false), 1e-6f);
        }
    }
}
