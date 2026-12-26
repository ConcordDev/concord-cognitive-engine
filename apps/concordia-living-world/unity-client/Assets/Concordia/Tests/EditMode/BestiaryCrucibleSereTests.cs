
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-C30 mirror. EditMode proof-blocked-runner.</summary>
    public class BestiaryCrucibleSereTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual("sere", BestiaryCrucibleSere.SereWorld);
            Assert.IsFalse(ConcordiaFlags.On(ConcordiaFlags.PlayBestiaryCrucibleSere));
        }
    }
}
