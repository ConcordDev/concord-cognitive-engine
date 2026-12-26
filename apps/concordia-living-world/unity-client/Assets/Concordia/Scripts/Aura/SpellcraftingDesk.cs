
namespace Concordia.Aura
{
    /// <summary>SY-G12 spellcrafting desk mirror (server wins;
    /// concordia-spellcrafting-desk.js). Real component slots from
    /// SpellcraftingContracts; empty catalog honest; cast cost only
    /// from a real cost row. cf.creative.spellcraftingDesk OFF.</summary>
    public static class SpellcraftingDesk
    {
        public static readonly string[] RequiredSlots =
            { "Source", "Form", "Delivery" };
        public static bool ComponentUsable(double condition) => condition > 0;
    }
}
