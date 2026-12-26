
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-C14 mirror. EditMode proof-blocked-runner.</summary>
    public class EnemyHealthBarTests
    {
        [Test] public void ServerHpOnly_HiddenWhenMissing()
        {
            Assert.AreEqual(0.5f, EnemyHealthBar.Fraction(50f, 100f, false), 1e-6f);
            Assert.AreEqual(-1f, EnemyHealthBar.Fraction(float.NaN, 100f, false), 1e-6f);
            Assert.AreEqual(-1f, EnemyHealthBar.Fraction(100f, 100f, false), 1e-6f);
            Assert.AreEqual(1f, EnemyHealthBar.Fraction(100f, 100f, true), 1e-6f);
            Assert.AreEqual(-1f, EnemyHealthBar.Fraction(0f, 100f, true), 1e-6f);
        }
    }
}
