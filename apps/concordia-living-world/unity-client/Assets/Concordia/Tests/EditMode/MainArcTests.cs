
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AD-06 mirror. EditMode proof-blocked-runner.</summary>
    public class MainArcTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual(11, MainArc.HubArcQuests + MainArc.SereArcQuests);
            Assert.IsFalse(ConcordiaFlags.On(ConcordiaFlags.QuestMainArc));
        }
    }
}
