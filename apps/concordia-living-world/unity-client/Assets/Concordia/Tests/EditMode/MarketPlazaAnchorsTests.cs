
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CP-W03 mirror. EditMode proof-blocked-runner.</summary>
    public class MarketPlazaAnchorsTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual(15, MarketPlazaAnchors.FreeAnchors(0));
            Assert.AreEqual(14, MarketPlazaAnchors.FreeAnchors(1));
            Assert.AreEqual(0, MarketPlazaAnchors.MoneyMoved);
        }
    }
}
