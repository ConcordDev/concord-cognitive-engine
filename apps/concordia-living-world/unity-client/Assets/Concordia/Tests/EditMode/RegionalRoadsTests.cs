
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>WF-W24 mirror. EditMode proof-blocked-runner.</summary>
    public class RegionalRoadsTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual("disputed_border", RegionalRoads.EdgeSource);

        }
    }
}
