
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AN-09 mirror. EditMode proof-blocked-runner.</summary>
    public class EmotesTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual(18, Emotes.MappedEmotes);
            Assert.AreEqual(3, Emotes.NamedGaps);
            Assert.IsTrue(Emotes.CooldownTuningPending);
        }
    }
}
