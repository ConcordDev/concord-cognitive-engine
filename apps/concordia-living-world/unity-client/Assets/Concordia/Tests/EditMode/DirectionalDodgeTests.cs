
using Concordia.Aura;
using NUnit.Framework;

namespace Concordia.Tests
{
    /// <summary>AN-F12: directional dodge. EditMode proof-blocked-runner.</summary>
    public class DirectionalDodgeTests
    {
        [Test]
        public void SectorsAndClips()
        {
            Assert.AreEqual(DodgeDirection.Forward, DirectionalDodge.DirectionForAngle(45f));
            Assert.AreEqual(DodgeDirection.Right, DirectionalDodge.DirectionForAngle(90f));
            Assert.AreEqual(DodgeDirection.Back, DirectionalDodge.DirectionForAngle(180f));
            Assert.AreEqual(DodgeDirection.Left, DirectionalDodge.DirectionForAngle(270f));
            Assert.AreEqual("Standing_Dodge_Backward",
                DirectionalDodge.ClipFor(DodgeDirection.Back, false));
            Assert.IsNull(DirectionalDodge.ClipFor(DodgeDirection.Left, false));
        }
    }
}
