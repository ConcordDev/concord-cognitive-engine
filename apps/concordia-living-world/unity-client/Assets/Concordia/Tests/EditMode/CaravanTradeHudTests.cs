
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-G17 mirror. EditMode proof-blocked-runner.</summary>
    public class CaravanTradeHudTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual("en-route", CaravanTradeHud.StateFor(0.5));
            Assert.AreEqual("arrived", CaravanTradeHud.StateFor(1));
            Assert.AreEqual("sparks", CaravanTradeHud.TradeCurrency);
        }
    }
}
