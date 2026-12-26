
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>MA-09 mirror. EditMode proof-blocked-runner.</summary>
    public class RatingSelfAssessmentTests
    {
        [Test] public void Mirror()
        {
            Assert.IsFalse(RatingSelfAssessment.RatingClaimed);
            Assert.IsTrue(RatingSelfAssessment.GoreDefaultOff);
        }
    }
}
