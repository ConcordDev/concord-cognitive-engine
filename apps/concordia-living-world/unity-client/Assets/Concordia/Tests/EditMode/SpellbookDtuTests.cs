
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CI-07 mirror. EditMode proof-blocked-runner.</summary>
    public class SpellbookDtuTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual(0, SpellbookDtu.SellMoneyMoved);
            Assert.IsTrue(SpellbookDtu.CanUse("a", "a", true));
            Assert.IsFalse(SpellbookDtu.CanUse("a", "b", true));
            Assert.IsFalse(SpellbookDtu.CanUse(null, "a", true));
        }
    }
}
