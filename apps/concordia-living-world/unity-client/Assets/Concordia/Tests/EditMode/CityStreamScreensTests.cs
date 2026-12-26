
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CI-12 mirror. EditMode proof-blocked-runner.</summary>
    public class CityStreamScreensTests
    {
        [Test] public void Mirror()
        {
            Assert.IsFalse(CityStreamScreens.FakeViewersAllowed);
        }
    }
}
