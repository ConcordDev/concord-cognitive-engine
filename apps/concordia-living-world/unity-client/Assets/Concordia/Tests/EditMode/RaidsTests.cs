
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AD-04 mirror. EditMode proof-blocked-runner.</summary>
    public class RaidsTests
    {
        [Test] public void Mirror()
        {
            Assert.That(Raids.Loot, Does.Contain("ccMoved 0"));
        }
    }
}
