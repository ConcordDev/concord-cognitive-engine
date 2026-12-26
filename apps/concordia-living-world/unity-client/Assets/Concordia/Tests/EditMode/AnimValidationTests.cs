
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AN-F24 mirror. EditMode proof-blocked-runner.</summary>
    public class AnimValidationTests
    {
        [Test] public void ReconcileAndBroken()
        {
            Assert.IsTrue(AnimValidation.Passes(3, 1, 1, 1) == false);
            Assert.IsTrue(AnimValidation.Passes(2, 1, 1, 0));
            Assert.IsFalse(AnimValidation.Reconciles(5, 1, 1, 0));
        }
    }
}
