
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>MA-08 mirror. EditMode proof-blocked-runner.</summary>
    public class SocialSafetyTests
    {
        [Test] public void BlockHidesBoth_MuteChatOnly()
        {
            var s = new SocialSafety();
            s.Blocked.Add("b1"); s.Muted.Add("m1");
            Assert.IsFalse(s.ChatVisible("b1"));
            Assert.IsFalse(s.PresenceVisible("b1"));
            Assert.IsFalse(s.ChatVisible("m1"));
            Assert.IsTrue(s.PresenceVisible("m1"));
            Assert.IsTrue(s.ChatVisible("ok1"));
        }
    }
}
