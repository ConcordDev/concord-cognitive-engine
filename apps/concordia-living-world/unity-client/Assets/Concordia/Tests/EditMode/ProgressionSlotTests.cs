
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AD-A32 mirror. EditMode proof-blocked-runner.</summary>
    public class ProgressionSlotTests
    {
        [Test] public void Curve()
        {
            Assert.AreEqual(1.0, ProgressionSlot.LevelFloat(0), 1e-9);
            Assert.AreEqual(10.0, ProgressionSlot.LevelFloat(162), 1e-9);
            Assert.AreEqual(162.0, ProgressionSlot.ExpForLevel(10), 1e-9);
        }
    }
}
