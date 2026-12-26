
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-01 mirror. EditMode proof-blocked-runner.</summary>
    public class ContentPacksTests
    {
        [Test] public void ManifestShape()
        {
            Assert.IsTrue(ContentPacks.ValidManifest("gameplaycore/combat", 1, 2));
            Assert.IsFalse(ContentPacks.ValidManifest("x", 0, 2));
            Assert.IsFalse(ContentPacks.ValidManifest("x", 1, 0));
        }
    }
}
