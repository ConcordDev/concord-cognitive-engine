
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>WF-08 mirror. EditMode proof-blocked-runner.</summary>
    public class NavTilesTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual(512, NavTiles.TileSizeM);
            Assert.IsFalse(NavTiles.Baked);

        }
    }
}
