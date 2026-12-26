
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-G14 mirror. EditMode proof-blocked-runner.</summary>
    public class CookingTests
    {
        [Test] public void CookingOnlyWhenDataSaysSo()
        {
            Assert.IsTrue(Cooking.IsCooking("consumable", false));
            Assert.IsTrue(Cooking.IsCooking("item", true));
            Assert.IsFalse(Cooking.IsCooking("item", false));
            Assert.IsTrue(Cooking.ValidEffect("stamina_regen", 1.5, 300000));
            Assert.IsFalse(Cooking.ValidEffect(null, 1.5, 300000));
        }
    }
}
