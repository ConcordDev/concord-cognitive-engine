
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-C08 mirror. EditMode proof-blocked-runner.</summary>
    public class ParryRiposteTests
    {
        [Test] public void WindowEdges()
        {
            Assert.AreEqual("parried", ParryRiposte.Judge(880f, 1000f));
            Assert.AreEqual("too-early", ParryRiposte.Judge(700f, 1000f));
            Assert.AreEqual("too-late", ParryRiposte.Judge(990f, 1000f));
        }
    }
}
