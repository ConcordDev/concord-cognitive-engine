
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AD-A26 mirror. EditMode proof-blocked-runner.</summary>
    public class ReputationEffectsTests
    {
        [Test] public void Mirror()
        {

            Assert.IsNull(ReputationEffects.PriceModifier("hated"));
            Assert.AreEqual(0.85, ReputationEffects.PriceModifier("exalted"));
            Assert.AreEqual(1.0, ReputationEffects.PriceModifier("neutral"));
        }
    }
}
