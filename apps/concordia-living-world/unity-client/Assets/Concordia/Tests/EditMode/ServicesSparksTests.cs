
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CI-15 mirror. EditMode proof-blocked-runner.</summary>
    public class ServicesSparksTests
    {
        [Test] public void Mirror()
        {

            Assert.IsTrue(ServicesSparks.RewardIsSparks("quest_reward"));
            Assert.IsFalse(ServicesSparks.RewardIsSparks("user_dtu_sale"));
            Assert.IsTrue(ServicesSparks.CcTerritory("creator_storefront"));
        }
    }
}
