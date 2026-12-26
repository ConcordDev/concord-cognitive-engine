
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CP-W21 mirror. EditMode proof-blocked-runner.</summary>
    public class CapitalInteriorsTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual(8, CapitalInteriors.Part1Size);
            Assert.AreEqual("proof-blocked-editor", CapitalInteriors.Placement);

        }
    }
}
