
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-C27 mirror. EditMode proof-blocked-runner.</summary>
    public class BestiarySunderingTunyaTests
    {
        [Test] public void Mirror()
        {

            Assert.IsTrue(BestiarySunderingTunya.HonestEmpty(0));
            Assert.IsFalse(BestiarySunderingTunya.HonestEmpty(33));
        }
    }
}
