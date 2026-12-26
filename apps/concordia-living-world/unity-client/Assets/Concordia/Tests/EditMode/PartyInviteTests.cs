
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>MU-M06 mirror. EditMode proof-blocked-runner.</summary>
    public class PartyInviteTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual(5, PartyInvite.States.Length);
            Assert.AreEqual(5, PartyInvite.MaxPartySize);
        }
    }
}
