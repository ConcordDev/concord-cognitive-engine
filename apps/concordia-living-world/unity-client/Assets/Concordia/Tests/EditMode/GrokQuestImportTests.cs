
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CP-04 mirror. EditMode proof-blocked-runner.</summary>
    public class GrokQuestImportTests
    {
        [Test] public void Mirror()
        {

            Assert.IsTrue(GrokQuestImport.IsAuthoredObjectiveType("talk_to"));
            Assert.IsFalse(GrokQuestImport.IsAuthoredObjectiveType("bogus"));

        }
    }
}
