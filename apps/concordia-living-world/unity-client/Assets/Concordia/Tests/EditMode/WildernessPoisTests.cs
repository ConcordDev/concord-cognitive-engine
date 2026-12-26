
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CP-W26 mirror. EditMode proof-blocked-runner.</summary>
    public class WildernessPoisTests
    {
        [Test] public void Mirror()
        {

            Assert.IsTrue(WildernessPois.IsRedacted(false));
            Assert.IsFalse(WildernessPois.IsRedacted(true));

        }
    }
}
