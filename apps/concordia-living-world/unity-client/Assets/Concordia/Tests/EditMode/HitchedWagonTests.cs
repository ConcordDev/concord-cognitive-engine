
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-W34 mirror. EditMode proof-blocked-runner.</summary>
    public class HitchedWagonTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual("hitched", HitchedWagon.Hitched);
        }
    }
}
