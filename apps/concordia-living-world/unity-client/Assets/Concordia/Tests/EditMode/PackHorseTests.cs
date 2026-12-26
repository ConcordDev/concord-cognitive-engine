
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-W33 mirror. EditMode proof-blocked-runner.</summary>
    public class PackHorseTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual("following", PackHorse.Following);
        }
    }
}
