
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>PF-06 mirror. EditMode proof-blocked-runner.</summary>
    public class HeapDownloadBudgetTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual("NOT MEASURED", HeapDownloadBudget.HeapStatus);
            Assert.IsFalse(HeapDownloadBudget.FitsDownload(4431492371L));
            Assert.IsTrue(HeapDownloadBudget.FitsDownload(1024));
        }
    }
}
