
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>MU-05 mirror. EditMode proof-blocked-runner.</summary>
    public class OverflowInstancesTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual("1,2#0", OverflowInstances.PrimaryInstance("1,2"));
            Assert.AreEqual(100, OverflowInstances.CellCapacity);
        }
    }
}
