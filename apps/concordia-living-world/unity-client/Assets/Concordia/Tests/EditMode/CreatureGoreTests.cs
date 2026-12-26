
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>MA-07 mirror. EditMode proof-blocked-runner.</summary>
    public class CreatureGoreTests
    {
        [Test] public void Mirror()
        {

            Assert.IsTrue(CreatureGore.NoBlood("undead"));
            Assert.IsFalse(CreatureGore.NoBlood("mammal"));
        }
    }
}
