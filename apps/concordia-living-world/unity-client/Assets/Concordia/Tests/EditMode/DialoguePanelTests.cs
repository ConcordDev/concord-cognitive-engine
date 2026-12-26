
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AD-A21 mirror. EditMode proof-blocked-runner.</summary>
    public class DialoguePanelTests
    {
        [Test] public void ChoicesOnlyAuthored()
        {
            Assert.IsTrue(DialoguePanel.ChoiceKnown(new[]{"a","b"}, "b"));
            Assert.IsFalse(DialoguePanel.ChoiceKnown(new[]{"a","b"}, "invented"));
            Assert.IsFalse(DialoguePanel.ChoiceKnown(null, "a"));
        }
    }
}
