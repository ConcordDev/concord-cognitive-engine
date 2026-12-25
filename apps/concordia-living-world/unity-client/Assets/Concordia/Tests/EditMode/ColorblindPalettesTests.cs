
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AU-P13 mirror. EditMode proof-blocked-runner.</summary>
    public class ColorblindPalettesTests
    {
        [Test] public void ContrastMath()
        {
            Assert.AreEqual(21.0,
                ColorblindPalettes.ContrastRatio(1, 0), 0.01);
            Assert.AreEqual(1.0,
                ColorblindPalettes.ContrastRatio(0.5, 0.5), 1e-9);
            Assert.AreNotEqual(ColorblindPalettes.HostileOkabeIto,
                ColorblindPalettes.FriendlyOkabeIto);
        }
    }
}
