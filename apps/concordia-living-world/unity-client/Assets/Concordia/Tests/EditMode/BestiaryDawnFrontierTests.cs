
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-C29 mirror. EditMode proof-blocked-runner.</summary>
    public class BestiaryDawnFrontierTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual("dawn", BestiaryDawnFrontier.DawnWorld);
        }
    }
}
