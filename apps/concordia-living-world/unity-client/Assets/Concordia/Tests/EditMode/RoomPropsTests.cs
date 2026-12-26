
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CP-INT-02 mirror. EditMode proof-blocked-runner.</summary>
    public class RoomPropsTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual("blocked_pending", RoomProps.BlockedLicence);

        }
    }
}
