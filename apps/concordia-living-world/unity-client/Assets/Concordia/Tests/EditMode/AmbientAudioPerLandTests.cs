
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AU-P06 mirror. EditMode proof-blocked-runner.</summary>
    public class AmbientAudioPerLandTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual(0, AmbientAudioPerLand.AmbientBedsInTree);
            Assert.IsFalse(AmbientAudioPerLand.BedInvented);
        }
    }
}
