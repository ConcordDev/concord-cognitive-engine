
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-G13 mirror. EditMode proof-blocked-runner.</summary>
    public class GatheringNodesTests
    {
        [Test] public void ToolCompatMatchesServer()
        {
            Assert.IsTrue(GatheringNodes.ToolCompatible("axe", "tree"));
            Assert.IsFalse(GatheringNodes.ToolCompatible("pickaxe", "tree"));
            Assert.IsTrue(GatheringNodes.ToolCompatible("hands", "herb"));
            Assert.AreEqual(12f, GatheringNodes.GatherRange);
        }
    }
}
