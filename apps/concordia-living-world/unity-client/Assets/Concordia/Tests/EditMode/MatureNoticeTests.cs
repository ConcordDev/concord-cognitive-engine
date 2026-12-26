
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>MA-11 mirror. EditMode proof-blocked-runner.</summary>
    public class MatureNoticeTests
    {
        [Test] public void ShownOnce_DeclineSticks()
        {
            Assert.IsTrue(MatureNotice.ShouldShow(0, null, true, true));
            Assert.IsFalse(MatureNotice.ShouldShow(1, "declined", true, true));
            Assert.IsFalse(MatureNotice.ShouldShow(0, null, false, true));
            Assert.IsFalse(MatureNotice.ShouldShow(0, null, true, false));
        }
    }
}
