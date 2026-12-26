
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CP-INT-01 mirror. EditMode proof-blocked-runner.</summary>
    public class InteriorGrammarTests
    {
        [Test] public void Mirror()
        {

            Assert.IsTrue(InteriorGrammar.Overlaps(0, 0, 5, 5, 2, 2, 5, 5));
            Assert.IsFalse(InteriorGrammar.Overlaps(0, 0, 5, 5, 5, 0, 5, 5));
        }
    }
}
