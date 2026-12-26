
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AD-A28 mirror. EditMode proof-blocked-runner.</summary>
    public class FactionWarsVisibleTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual("war", FactionWarsVisible.WarRelationship);
            Assert.IsFalse(ConcordiaFlags.On(ConcordiaFlags.PlayFactionWarsVisible));
        }
    }
}
