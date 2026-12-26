
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CP-07 mirror. EditMode proof-blocked-runner.</summary>
    public class MeshyPlacementTests
    {
        [Test] public void Mirror()
        {

            Assert.IsFalse(MeshyPlacement.Placeable("blocked_pending"));
            Assert.AreEqual(66, MeshyPlacement.FilesFor(33));
        }
    }
}
