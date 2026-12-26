
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>WF-10 mirror. EditMode proof-blocked-runner.</summary>
    public class MovementAuthorityTests
    {
        [Test] public void Mirror()
        {
            Assert.IsTrue(MovementAuthority.WithinSpeedBound(10, 1000));
            Assert.IsFalse(MovementAuthority.WithinSpeedBound(500, 100));
        }
    }
}
