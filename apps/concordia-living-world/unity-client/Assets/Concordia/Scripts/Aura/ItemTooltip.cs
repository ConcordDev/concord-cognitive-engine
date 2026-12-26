
namespace Concordia.Aura
{
    /// <summary>SY-G04 tooltip mirror (server wins;
    /// concordia-item-tooltip.js). Affixes render only from the item's
    /// rolled data; absent affix data is unknown (null server-side),
    /// never an invented empty roll. SY-G02 editor dep labelled.
    /// cf.gear.tooltips OFF.</summary>
    public static class ItemTooltip
    {
        public static string FormatAffix(string label, double value,
            string element, string stat)
        {
            if (string.IsNullOrEmpty(label) || string.IsNullOrEmpty(stat)) return null;
            string sign = value > 0 ? "+" : "";
            string elem = string.IsNullOrEmpty(element) ? "" : " " + element;
            string v = value == System.Math.Floor(value)
                ? ((long)value).ToString() : value.ToString("0.##");
            return label + ": " + sign + v + elem + " " + stat;
        }
    }
}
