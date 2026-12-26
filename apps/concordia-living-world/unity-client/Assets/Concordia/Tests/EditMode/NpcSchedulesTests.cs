
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AD-A23 mirror. EditMode proof-blocked-runner.</summary>
    public class NpcSchedulesTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual(0, NpcSchedules.BlockForPhase(0.0));
            Assert.AreEqual(6, NpcSchedules.BlockForPhase(0.75));
        }
    }
}
