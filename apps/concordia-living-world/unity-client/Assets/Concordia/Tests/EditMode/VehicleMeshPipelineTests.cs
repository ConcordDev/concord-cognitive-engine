
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-06 mirror. EditMode proof-blocked-runner.</summary>
    public class VehicleMeshPipelineTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual(5, VehicleMeshPipeline.VehicleKinds);
            Assert.AreEqual(0, VehicleMeshPipeline.Generated);
        }
    }
}
