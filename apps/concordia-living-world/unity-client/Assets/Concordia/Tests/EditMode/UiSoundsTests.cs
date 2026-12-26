
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AU-P05 mirror. EditMode proof-blocked-runner.</summary>
    public class UiSoundsTests
    {
        [Test] public void Mirror()
        {

            Assert.IsTrue(UiSounds.KnownCue("ui:click"));
            Assert.AreEqual(0, UiSounds.Gain(false, false, 1, 1));
            Assert.AreEqual(0, UiSounds.Gain(true, true, 1, 1));
            Assert.AreEqual(0.4, UiSounds.Gain(true, false, 0.5, 0.8), 1e-9);
        }
    }
}
