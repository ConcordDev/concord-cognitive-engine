
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AD-01 mirror. EditMode proof-blocked-runner.</summary>
    public class QuestAuthorityTests
    {
        [Test] public void FlagOffLegacyUnchanged_FlagOnRedirects()
        {
            Assert.AreEqual("legacy-unchanged", QuestAuthority.Route("sim-quests", false));
            Assert.AreEqual("authority-redirect", QuestAuthority.Route("sim-quests", true));
            Assert.AreEqual("authority", QuestAuthority.Route("report-progress", false));
            Assert.AreEqual("authority", QuestAuthority.Route("report-progress", true));
        }
    }
}
