
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CP-W27 mirror. EditMode proof-blocked-runner.</summary>
    public class WildernessPoisBTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual(9, WildernessPoisB.LandsCovered);
            Assert.IsFalse(ConcordiaFlags.On(ConcordiaFlags.ContentWildernessPoisB));
        }
    }
}
