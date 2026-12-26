
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>WF-07 mirror. EditMode proof-blocked-runner.</summary>
    public class ScatterInstancingTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual(32, ScatterInstancing.StrideBytes);
            Assert.AreEqual(8, ScatterInstancing.StrideFloats);

        }
    }
}
