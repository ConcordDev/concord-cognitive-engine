
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>MA-01 mirror. EditMode proof-blocked-runner.</summary>
    public class MatureSettingsTests
    {
        [Test] public void SafestUnlessEligibleAndFlagOn()
        {
            Assert.AreEqual("off", MatureSettings.EffectiveGore("full", false, true));
            Assert.AreEqual("off", MatureSettings.EffectiveGore("full", true, false));
            Assert.AreEqual("full", MatureSettings.EffectiveGore("full", true, true));
            Assert.AreEqual("off", MatureSettings.EffectiveGore("bogus", true, true));
        }
    }
}
