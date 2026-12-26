
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-C23 mirror. EditMode proof-blocked-runner.</summary>
    public class AttackTokensTests
    {
        [Test] public void LimitsPinned()
        {
            Assert.AreEqual(2, AttackTokens.MaxConcurrentAttackersProposal);
            Assert.AreEqual(4000f, AttackTokens.TokenTtlMsProposal, 1e-6f);
        }
    }
}
