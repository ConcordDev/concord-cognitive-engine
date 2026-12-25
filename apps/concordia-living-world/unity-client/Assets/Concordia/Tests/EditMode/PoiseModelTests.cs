
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-C10 mirror. EditMode proof-blocked-runner.</summary>
    public class PoiseModelTests
    {
        [Test] public void AccumulateDecayStaggerReset()
        {
            var p = new PoiseModel(13f);
            Assert.IsFalse(p.ApplyHit(10f, 0f));
            Assert.IsFalse(p.ApplyHit(1f, 1f)); // decay 4 -> 7, +1 = 8
            Assert.AreEqual(8f, p.Accumulated, 1e-6f);
            Assert.IsTrue(p.ApplyHit(5f, 0f)); // 13 >= budget
            Assert.AreEqual(0f, p.Accumulated, 1e-6f);
            Assert.AreEqual(1, p.StaggerCount);
        }
    }
}
