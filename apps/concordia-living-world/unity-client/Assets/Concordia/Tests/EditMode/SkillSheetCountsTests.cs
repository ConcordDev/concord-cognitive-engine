
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-C38 mirror. EditMode proof-blocked-runner.</summary>
    public class SkillSheetCountsTests
    {
        [Test] public void DedupeKeyShape()
        {
            Assert.AreEqual("combat:hit:1",
                SkillSheetCounts.DedupeKey("combat:hit", "1"));
            Assert.IsNull(SkillSheetCounts.DedupeKey("combat:hit", ""));
        }
    }
}
