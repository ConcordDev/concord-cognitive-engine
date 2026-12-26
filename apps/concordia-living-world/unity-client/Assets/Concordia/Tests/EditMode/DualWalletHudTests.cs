
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CI-G16 mirror. EditMode proof-blocked-runner.</summary>
    public class DualWalletHudTests
    {
        [Test] public void Mirror()
        {

            Assert.IsTrue(DualWalletHud.SparksSpendableInWorld);
            Assert.IsFalse(DualWalletHud.ConcordCoinSpendableInWorld);
            Assert.IsFalse(DualWalletHud.SpendAllowed("concord_coin"));
            Assert.IsTrue(DualWalletHud.SpendAllowed("sparks"));
        }
    }
}
