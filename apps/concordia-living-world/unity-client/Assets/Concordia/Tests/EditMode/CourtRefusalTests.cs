
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-C18 mirror. EditMode proof-blocked-runner.</summary>
    public class CourtRefusalTests
    {
        [Test] public void FlowerLawRefuses_ArenaExcepted()
        {
            Assert.IsTrue(CourtRefusal.Refused(true, false));
            Assert.IsFalse(CourtRefusal.Refused(true, true));
            Assert.IsFalse(CourtRefusal.Refused(false, false));
        }
    }
}
