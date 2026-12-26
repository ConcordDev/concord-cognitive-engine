
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>MU-M10 mirror. EditMode proof-blocked-runner.</summary>
    public class TwoClientTestTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual(6, TwoClientTest.Steps.Length);
            Assert.IsTrue(TwoClientTest.UnityLeg.Contains("proof-blocked"));
        }
    }
}
