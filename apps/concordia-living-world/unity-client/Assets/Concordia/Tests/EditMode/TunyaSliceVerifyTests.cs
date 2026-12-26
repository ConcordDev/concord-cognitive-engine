
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-03 mirror. EditMode proof-blocked-runner.</summary>
    public class TunyaSliceVerifyTests
    {
        [Test] public void SliceIds()
        {
            Assert.IsTrue(TunyaSliceVerify.RecipeId.EndsWith("/iron_ingot"));
            Assert.AreEqual("proof-blocked-editor",
                TunyaSliceVerify.RuntimeProof);
        }
    }
}
