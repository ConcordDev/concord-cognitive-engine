
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AD-A22 mirror. EditMode proof-blocked-runner.</summary>
    public class DialogueTreesTests
    {
        [Test] public void Mirror()
        {

            Assert.IsTrue(DialogueTrees.Valid(0, 0, 0));
            Assert.IsFalse(DialogueTrees.Valid(1, 0, 0));
        }
    }
}
