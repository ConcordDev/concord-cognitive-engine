
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AD-05 mirror. EditMode proof-blocked-runner.</summary>
    public class CompanionsTests
    {
        [Test] public void Mirror()
        {
            Assert.That(Companions.Loyalty, Does.Contain("tuning-pending"));
        }
    }
}
