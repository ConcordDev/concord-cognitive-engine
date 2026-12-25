
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CP-05 mirror. EditMode proof-blocked-runner.</summary>
    public class CreaturesCompileTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual("concordia-hub/plaza_strider",
                CreaturesCompile.SortKey("concordia-hub", "plaza_strider"));
        }
    }
}
