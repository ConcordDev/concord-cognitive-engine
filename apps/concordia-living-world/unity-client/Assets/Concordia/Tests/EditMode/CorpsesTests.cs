
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>MA-06 mirror. EditMode proof-blocked-runner.</summary>
    public class CorpsesTests
    {
        [Test] public void PresentationGate()
        {
            Assert.AreEqual("fade", Corpses.Presentation("court", true, true, true, "full"));
            Assert.AreEqual("fade", Corpses.Presentation("wilds", true, true, true, "off"));
            Assert.AreEqual("corpse", Corpses.Presentation("wilds", true, true, true, "full"));
        }
    }
}
