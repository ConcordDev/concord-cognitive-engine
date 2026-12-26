
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AD-A30 mirror. EditMode proof-blocked-runner.</summary>
    public class HordeExtractionTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual("extracted", HordeExtraction.Extracted);
        }
    }
}
