
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-C37 mirror. EditMode proof-blocked-runner.</summary>
    public class SpellcastingTests
    {
        [Test] public void ResourceAndCooldown()
        {
            Assert.IsTrue(Spellcasting.CanCast(50, 18, 0, 0));
            Assert.IsFalse(Spellcasting.CanCast(1, 18, 0, 0));
            Assert.IsFalse(Spellcasting.CanCast(50, 18, 2000, 1000));
        }
    }
}
