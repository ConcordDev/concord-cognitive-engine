
namespace Concordia.Aura
{
    /// <summary>SY-G03 equipment slots mirror (server wins;
    /// concordia-equipment-slots.js). Real player_equipment columns;
    /// two-handed occupies both hands; no invented slot affinity.
    /// SY-G02 editor dep labelled. cf.gear.equipmentSlots OFF.</summary>
    public static class EquipmentSlots
    {
        public static string ResolveSlot(string slot)
        {
            switch (slot)
            {
                case "head": return "head";
                case "chest": case "body": return "body";
                case "main_hand": case "right_hand": return "right_hand";
                case "off_hand": case "left_hand": return "left_hand";
                case "neck": case "ring_left": case "ring_right":
                case "trinket": case "accessory": return "accessory";
                default: return null;
            }
        }
        public static bool HandAllowed(string slot, string handedness, bool isWeapon)
        {
            string t = ResolveSlot(slot);
            if (t == null) return false;
            if (t == "head" || t == "body" || t == "accessory") return true;
            if (!isWeapon) return false;
            if (handedness == "two") return true; // occupies both hands
            if (handedness == "left") return t == "left_hand";
            if (handedness == "right") return t == "right_hand";
            return true; // either
        }
    }
}
