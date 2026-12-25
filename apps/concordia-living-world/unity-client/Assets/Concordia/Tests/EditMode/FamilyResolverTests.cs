
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AR-12 mirror. EditMode proof-blocked-runner.</summary>
    public class FamilyResolverTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual(25823, FamilyResolver.CatalogRows);
            Assert.IsFalse(FamilyResolver.Resolvable("blocked_pending"));
            Assert.IsTrue(FamilyResolver.Resolvable("tradeable"));
            Assert.IsTrue(FamilyResolver.Resolvable("in_game_only"));
        }
    }
}
