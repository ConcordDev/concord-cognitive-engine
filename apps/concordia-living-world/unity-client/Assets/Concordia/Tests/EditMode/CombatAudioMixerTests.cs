
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AU-P04 mirror. EditMode proof-blocked-runner.</summary>
    public class CombatAudioMixerTests
    {
        [Test] public void DuckAndMute()
        {
            Assert.AreEqual(1.0, CombatAudioMixer.AmbienceGain(1, 1, false, false), 1e-9);
            Assert.Less(CombatAudioMixer.AmbienceGain(1, 1, true, false), 0.4);
            Assert.AreEqual(0.0, CombatAudioMixer.AmbienceGain(1, 1, true, true));
        }
    }
}
