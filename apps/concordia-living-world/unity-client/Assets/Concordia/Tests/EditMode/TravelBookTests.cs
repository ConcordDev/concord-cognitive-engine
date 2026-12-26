
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>WF-W30 mirror. EditMode proof-blocked-runner.</summary>
    public class TravelBookTests
    {
        [Test] public void Mirror()
        {

            Assert.IsTrue(TravelBook.UndiscoveredHidden);
            Assert.IsTrue(TravelBook.CanDiscover("tunya",
                new[] { "concordia-hub", "tunya" }));
            Assert.IsFalse(TravelBook.CanDiscover("atlantis",
                new[] { "concordia-hub", "tunya" }));
        }
    }
}
