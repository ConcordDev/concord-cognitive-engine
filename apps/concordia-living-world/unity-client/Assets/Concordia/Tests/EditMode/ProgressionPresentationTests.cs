
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-02 mirror. EditMode proof-blocked-runner.</summary>
    public class ProgressionPresentationTests
    {
        [Test] public void Mirror()
        {

            Assert.IsTrue(ProgressionPresentation.LevelUp(2, 3, "server"));
            Assert.IsFalse(ProgressionPresentation.LevelUp(2, 99, "client"));
            Assert.IsFalse(ProgressionPresentation.LevelUp(3, 3, "server"));
        }
    }
}
