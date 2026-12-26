
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>MU-M02 mirror. EditMode proof-blocked-runner.</summary>
    public class RemotePlayersTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual(5.0, RemotePlayers.Lerp(0, 10, 0.5));
            Assert.AreEqual(10.0, RemotePlayers.Lerp(0, 10, 2.0));
        }
    }
}
