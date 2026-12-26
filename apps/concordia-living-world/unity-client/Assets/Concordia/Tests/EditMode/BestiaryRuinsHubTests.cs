
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-C26 mirror. EditMode proof-blocked-runner.</summary>
    public class BestiaryRuinsHubTests
    {
        [Test] public void Mirror()
        {

            Assert.IsTrue(BestiaryRuinsHub.ShowsName(true));
            Assert.IsFalse(BestiaryRuinsHub.ShowsName(false));
        }
    }
}
