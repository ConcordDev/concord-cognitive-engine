
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AD-A31 mirror. EditMode proof-blocked-runner.</summary>
    public class SkillSheetTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual(1, SkillSheet.LevelForExp(0));
            Assert.AreEqual(4, SkillSheet.LevelForExp(18));
            Assert.AreEqual(2, SkillSheet.LevelForExp(2));
        }
    }
}
