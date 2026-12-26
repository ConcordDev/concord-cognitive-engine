
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-C28 mirror. EditMode proof-blocked-runner.</summary>
    public class BestiaryCrimeGridTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual("cyber", BestiaryCrimeGrid.GridWorld);
        }
    }
}
