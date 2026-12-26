
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>WF-06 mirror. EditMode proof-blocked-runner.</summary>
    public class HlodImpostorTests
    {
        [Test] public void Mirror()
        {

            Assert.IsTrue(HlodImpostor.IsImpostorFamily("freepacks/nature"));
            Assert.IsFalse(HlodImpostor.IsImpostorFamily("hubkit"));

        }
    }
}
