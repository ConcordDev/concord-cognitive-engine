
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CI-16 mirror. EditMode proof-blocked-runner.</summary>
    public class ConcordExchangeTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual(0, ConcordExchange.MoneyMoved);
            Assert.IsTrue(ConcordExchange.RecordOnly);
        }
    }
}
