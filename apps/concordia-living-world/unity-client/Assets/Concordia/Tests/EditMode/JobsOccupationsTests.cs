
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-07 mirror. EditMode proof-blocked-runner.</summary>
    public class JobsOccupationsTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual(13, JobsOccupations.JobTypes);
            Assert.AreEqual(0, JobsOccupations.CcMoved);
        }
    }
}
