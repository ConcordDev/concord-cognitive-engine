
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-G04 mirror. EditMode proof-blocked-runner.</summary>
    public class ItemTooltipTests
    {
        [Test] public void FormatsOnlyRealAffixData()
        {
            Assert.AreEqual("Keen: +7 enchantmentBonus",
                ItemTooltip.FormatAffix("Keen", 7, null, "enchantmentBonus"));
            Assert.AreEqual("Flaming: +9 fire element",
                ItemTooltip.FormatAffix("Flaming", 9, "fire", "element"));
            Assert.IsNull(ItemTooltip.FormatAffix(null, 7, null, "x"));
        }
    }
}
