
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AR-14 mirror. EditMode proof-blocked-runner.</summary>
    public class PrimReplacementTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual("proof-blocked-editor", PrimReplacement.Placement);
        }
    }
}
