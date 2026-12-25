
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AD-A07 mirror. EditMode proof-blocked-runner.</summary>
    public class RelicAnyOfTravelTests
    {
        [Test] public void ServerAuthoritative()
        {
            Assert.IsTrue(RelicAnyOfTravel.TravelComplete("crime", "crime"));
            Assert.IsFalse(RelicAnyOfTravel.TravelComplete("crime", "concordia-hub"));
            Assert.IsTrue(RelicAnyOfTravel.RelicHeld(1, 1));
            Assert.IsFalse(RelicAnyOfTravel.RelicHeld(0, 1));
        }
    }
}
