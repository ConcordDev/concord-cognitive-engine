
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-10 mirror. EditMode proof-blocked-runner.</summary>
    public class UnifiedDefenseTests
    {
        [Test] public void OneGrammar()
        {
            Assert.AreEqual("Concordia.Core.HitResolver", UnifiedDefense.Resolver);
            Assert.IsFalse(UnifiedDefense.RetiredEvaluatorAvailable);
        }
    }
}
