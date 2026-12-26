
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AD-A10 mirror. EditMode proof-blocked-runner.</summary>
    public class BranchClueObjectiveTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual("record", BranchClueObjective.Decide(null, "a"));
            Assert.AreEqual("idempotent", BranchClueObjective.Decide("a", "a"));
            Assert.AreEqual("branch-already-decided",
                BranchClueObjective.Decide("a", "b"));
        }
    }
}
