
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CP-11 mirror. EditMode proof-blocked-runner.</summary>
    public class CompanionsContentTests
    {
        [Test] public void Mirror()
        {
            Assert.That(CompanionsContent.Cp03, Does.Contain("NOT FOUND"));
        }
    }
}
