
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>MU-M07 mirror. EditMode proof-blocked-runner.</summary>
    public class PartyHudTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual(0.5, PartyHud.BarFraction(50, 100).Value);
            Assert.IsNull(PartyHud.BarFraction(null, 100));
        }
    }
}
