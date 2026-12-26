
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AD-A06 mirror. EditMode proof-blocked-runner.</summary>
    public class ObserveObjectiveTests
    {
        [Test] public void Radius()
        {
            Assert.IsTrue(ObserveObjective.WithinRadius(5));
            Assert.IsFalse(ObserveObjective.WithinRadius(100));
        }
    }
}
