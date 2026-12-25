
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-C09 mirror. EditMode proof-blocked-runner.</summary>
    public class PerilCounterTests
    {
        [Test] public void CounterTable()
        {
            Assert.IsTrue(PerilCounter.Negates("thrust", "dodge"));
            Assert.IsFalse(PerilCounter.Negates("thrust", "block"));
            Assert.IsTrue(PerilCounter.Negates("grab", "parry"));
            Assert.IsFalse(PerilCounter.Negates(null, "dodge"));
        }
    }
}
