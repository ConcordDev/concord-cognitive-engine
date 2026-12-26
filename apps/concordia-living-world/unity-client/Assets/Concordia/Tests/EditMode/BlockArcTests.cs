
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-C07 mirror. EditMode proof-blocked-runner.</summary>
    public class BlockArcTests
    {
        [Test] public void FrontalInside_BackOutside_Wrap()
        {
            Assert.IsTrue(BlockArc.InsideArc(0f, 69f));
            Assert.IsFalse(BlockArc.InsideArc(0f, 71f));
            Assert.IsFalse(BlockArc.InsideArc(0f, 180f));
            Assert.IsTrue(BlockArc.InsideArc(350f, 10f)); // wrap: delta 20
        }
    }
}
