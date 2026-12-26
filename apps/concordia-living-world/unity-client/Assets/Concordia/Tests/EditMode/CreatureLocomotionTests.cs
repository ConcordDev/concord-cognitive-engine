
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AN-F20 mirror. EditMode proof-blocked-runner.</summary>
    public class CreatureLocomotionTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual("biped", CreatureLocomotion.Family("humanoid"));
            Assert.AreEqual("winged",
                CreatureLocomotion.Family("winged_biped"));
        }
    }
}
