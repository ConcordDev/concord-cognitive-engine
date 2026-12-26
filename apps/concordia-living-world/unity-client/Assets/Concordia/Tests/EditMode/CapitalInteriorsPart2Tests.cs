
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CP-W22 mirror. EditMode proof-blocked-runner.</summary>
    public class CapitalInteriorsPart2Tests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual(6, CapitalInteriorsPart2.Part2Capitals);
            Assert.IsFalse(ConcordiaFlags.On(ConcordiaFlags.ContentCapitalInteriorsPart2));
        }
    }
}
