
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AN-02 mirror. EditMode proof-blocked-runner.</summary>
    public class NpcBodiesTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual(108, NpcBodies.CharacterRows);
            Assert.AreEqual("in_game_only", NpcBodies.LicenseClass);
            Assert.IsFalse(NpcBodies.RawBytesCommitted);
        }
    }
}
