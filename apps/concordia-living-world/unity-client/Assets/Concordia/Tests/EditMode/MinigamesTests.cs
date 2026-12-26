
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CI-13 mirror. EditMode proof-blocked-runner.</summary>
    public class MinigamesTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual(10, Minigames.RegistryTotal);
            Assert.IsFalse(Minigames.EntryFeeInvented);
        }
    }
}
