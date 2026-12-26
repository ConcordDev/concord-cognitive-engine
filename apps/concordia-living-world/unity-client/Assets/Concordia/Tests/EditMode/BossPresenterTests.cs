
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-C31 mirror. EditMode proof-blocked-runner.</summary>
    public class BossPresenterTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual(2, BossPresenter.PhaseIndex(0.25, new[] { 0.66, 0.33 }));
            Assert.AreEqual(0, BossPresenter.PhaseIndex(0.9, new[] { 0.66, 0.33 }));
            Assert.AreEqual(0, BossPresenter.PhaseIndex(0.5, null));

        }
    }
}
