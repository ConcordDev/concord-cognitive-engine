
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>WF-W23 mirror. EditMode proof-blocked-runner.</summary>
    public class StreetGridTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual(5, StreetGrid.DefaultSpacingUnits);

        }
    }
}
