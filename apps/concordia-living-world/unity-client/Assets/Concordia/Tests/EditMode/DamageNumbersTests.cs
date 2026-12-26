
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-C15 mirror. EditMode proof-blocked-runner.</summary>
    public class DamageNumbersTests
    {
        [Test] public void Format_Toggle()
        {
            Assert.AreEqual("42", DamageNumbers.Format(42.4f, false, true));
            Assert.AreEqual("42!", DamageNumbers.Format(42.4f, true, true));
            Assert.IsNull(DamageNumbers.Format(42f, false, false));
            Assert.IsNull(DamageNumbers.Format(0f, false, true));
        }
    }
}
