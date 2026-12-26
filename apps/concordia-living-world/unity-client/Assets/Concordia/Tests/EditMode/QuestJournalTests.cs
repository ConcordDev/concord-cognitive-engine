
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AD-A02 mirror. EditMode proof-blocked-runner.</summary>
    public class QuestJournalTests
    {
        [Test] public void LinesMatchServerModel()
        {
            Assert.AreEqual("[x] Reach TEST place 1/1",
                QuestJournal.ObjectiveLine(true, "Reach TEST place", 1, 1));
            Assert.AreEqual("[ ] gather herb 2/3",
                QuestJournal.ObjectiveLine(false, "gather herb", 2, 3));
            Assert.AreEqual("TEST-q2 (title missing)",
                QuestJournal.TitleLine("TEST-q2", true));
        }
    }
}
