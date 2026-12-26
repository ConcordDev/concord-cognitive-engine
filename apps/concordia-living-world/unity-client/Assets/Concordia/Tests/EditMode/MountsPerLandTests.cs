
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-05 mirror. EditMode proof-blocked-runner.</summary>
    public class MountsPerLandTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual(0, MountsPerLand.ConfirmedMounts);
            Assert.IsFalse(MountsPerLand.SpeedInvented);
        }
    }
}
