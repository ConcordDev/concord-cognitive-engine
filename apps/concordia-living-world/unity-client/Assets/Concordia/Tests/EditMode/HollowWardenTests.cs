
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-C32 mirror. EditMode proof-blocked-runner.</summary>
    public class HollowWardenTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual("hollow_warden", HollowWarden.EncounterId);
        }
    }
}
