
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>WF-11 mirror. EditMode proof-blocked-runner.</summary>
    public class WaterCoastsTests
    {
        [Test] public void Mirror()
        {

            Assert.IsTrue(WaterCoasts.InSwimVolume(0, 4.9, 0, -10, 10, -10, 10, 5, 2));
            Assert.IsFalse(WaterCoasts.InSwimVolume(0, 500, 0, -10, 10, -10, 10, 5, 2));

        }
    }
}
