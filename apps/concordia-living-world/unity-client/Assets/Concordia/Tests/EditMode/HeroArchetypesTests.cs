
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CP-09 mirror. EditMode proof-blocked-runner.</summary>
    public class HeroArchetypesTests
    {
        [Test] public void Mirror()
        {

            Assert.IsTrue(HeroArchetypes.IsUndead("Warzombie_F.fbx"));
            Assert.IsFalse(HeroArchetypes.IsUndead("Demon_T.fbx"));
        }
    }
}
