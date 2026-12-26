
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AD-02 mirror. EditMode proof-blocked-runner.</summary>
    public class LivingLoopTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual("ok", LivingLoop.Status(true, false, 1, 4));
            Assert.AreEqual("over-budget-deferred",
                LivingLoop.Status(true, false, 10, 4));
            Assert.AreEqual("not-wired", LivingLoop.Status(false, false, 0, 4));
        }
    }
}
