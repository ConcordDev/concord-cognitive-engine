
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AD-A04 mirror. EditMode proof-blocked-runner.</summary>
    public class QuestGiversTests
    {
        [Test] public void MarkerRules()
        {
            Assert.AreEqual("available", QuestGivers.MarkerFor("npc-1", null));
            Assert.IsNull(QuestGivers.MarkerFor("npc-1", "active"));
            Assert.IsNull(QuestGivers.MarkerFor(null, null));
        }
    }
}
