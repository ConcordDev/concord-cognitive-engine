
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AD-A11 mirror. EditMode proof-blocked-runner.</summary>
    public class CraftObjectivesTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual(3, CraftObjectives.Cap(2, 5, 3));
            Assert.AreEqual(2, CraftObjectives.Cap(1, 1, 3));
        }
    }
}
