
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-G10 mirror. EditMode proof-blocked-runner.</summary>
    public class CraftPathTests
    {
        [Test] public void PlanNeedsKnownOutputAndIngredients()
        {
            Assert.IsTrue(CraftPath.PlanOk(true, true, new[]{3,1}, new[]{2,1}));
            Assert.IsFalse(CraftPath.PlanOk(true, false, new[]{3,1}, new[]{2,1}));
            Assert.IsFalse(CraftPath.PlanOk(true, true, new[]{1,1}, new[]{2,1}));
        }
    }
}
