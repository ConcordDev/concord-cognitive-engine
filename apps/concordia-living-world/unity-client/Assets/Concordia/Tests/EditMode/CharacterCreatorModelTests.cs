
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AU-04 mirror. EditMode proof-blocked-runner.</summary>
    public class CharacterCreatorModelTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual(0.6, CharacterCreatorModel.ClampSlider(2, 0.05, 0.6));
            Assert.IsTrue(CharacterCreatorModel.HairKnown(3, 6));
            Assert.IsFalse(CharacterCreatorModel.HairKnown(99, 6));
        }
    }
}
