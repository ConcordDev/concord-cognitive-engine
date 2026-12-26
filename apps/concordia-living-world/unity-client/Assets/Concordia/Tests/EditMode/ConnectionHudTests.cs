using Concordia.Aura;
using NUnit.Framework;

namespace Concordia.Tests
{
    /// <summary>MU-M01 EditMode: connection state derivation is honest —
    /// connected only after hello, reconnecting only after a prior
    /// connection, offline otherwise; labels carry no invented metric.</summary>
    public class ConnectionHudTests
    {
        [SetUp]
        public void SetUp() { ConcordiaFlags.ResetForTests(); }

        [TearDown]
        public void TearDown() { ConcordiaFlags.ResetForTests(); }

        [Test]
        public void DeriveStates()
        {
            Assert.AreEqual(ConnectionHud.State.Offline,
                ConnectionHud.Derive(socketOpen: false, ready: false, everConnected: false));
            Assert.AreEqual(ConnectionHud.State.Connecting,
                ConnectionHud.Derive(socketOpen: true, ready: false, everConnected: false));
            Assert.AreEqual(ConnectionHud.State.Connected,
                ConnectionHud.Derive(socketOpen: true, ready: true, everConnected: false));
            Assert.AreEqual(ConnectionHud.State.Reconnecting,
                ConnectionHud.Derive(socketOpen: false, ready: false, everConnected: true));
            Assert.AreEqual(ConnectionHud.State.Reconnecting,
                ConnectionHud.Derive(socketOpen: true, ready: false, everConnected: true));
        }

        [Test]
        public void LabelsHonestAndFlagDefaultsOff()
        {
            Assert.False(ConnectionHud.Enabled, "cf.mmo.hud defaults off");
            Assert.AreEqual("● connected · concordia-hub",
                ConnectionHud.Label(ConnectionHud.State.Connected, "concordia-hub", null));
            Assert.AreEqual("○ offline (no_gateway)",
                ConnectionHud.Label(ConnectionHud.State.Offline, "concordia-hub", "no_gateway"));
            StringAssert.DoesNotContain("ms",
                ConnectionHud.Label(ConnectionHud.State.Connected, "concordia-hub", null));
        }
    }
}
