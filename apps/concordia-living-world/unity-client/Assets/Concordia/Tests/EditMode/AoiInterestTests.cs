
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>WF-09 mirror. EditMode proof-blocked-runner.</summary>
    public class AoiInterestTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual("1,-1", AoiInterest.CellKey(65, -1));
            Assert.AreEqual(64.0, AoiInterest.CellM);
        }
    }
}
