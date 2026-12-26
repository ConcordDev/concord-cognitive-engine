
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AD-A27 mirror. EditMode proof-blocked-runner.</summary>
    public class CrimeHeatTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual(100, CrimeHeat.HeatMax);
            Assert.IsFalse(ConcordiaFlags.On(ConcordiaFlags.PlayCrimeHeat));
        }
    }
}
