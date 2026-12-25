
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AD-A16 mirror. EditMode proof-blocked-runner.</summary>
    public class HubStoriesTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual("unattributed-in-authored-data",
                HubStories.Attribution(false, false));
            Assert.AreEqual("authored-tag", HubStories.Attribution(true, false));
        }
    }
}
