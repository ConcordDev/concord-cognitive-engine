
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>MU-M05 mirror. EditMode proof-blocked-runner.</summary>
    public class ChatPanelTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual(4, ChatPanel.Channels.Length);
            Assert.IsFalse(ChatPanel.ProfanityFilterPresent);
        }
    }
}
