
using System.Collections.Generic;
namespace Concordia.Aura
{
    /// <summary>SY-G01 inventory model mirror (server wins;
    /// concordia-inventory-model.js). MAX_SLOTS 24 cited from
    /// routes/world.js; stacking by item+quality; unknown weight is
    /// null on the server, never defaulted. GATE-2 editor dep labelled.
    /// cf.gear.inventoryModel OFF.</summary>
    public sealed class InventoryModel
    {
        public const int MaxSlots = 24;
        public sealed class Row { public string ItemId; public int Quantity; public int Quality; }
        public readonly List<Row> Rows = new List<Row>();
        public bool Add(string itemId, int quantity, int quality)
        {
            if (string.IsNullOrEmpty(itemId) || quantity <= 0) return false;
            foreach (var r in Rows)
                if (r.ItemId == itemId && r.Quality == quality) { r.Quantity += quantity; return true; }
            if (Rows.Count >= MaxSlots) return false; // inventory-full, honest
            Rows.Add(new Row { ItemId = itemId, Quantity = quantity, Quality = quality });
            return true;
        }
    }
}
