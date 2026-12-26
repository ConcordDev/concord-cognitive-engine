
namespace Concordia.Aura
{
    /// <summary>SY-G13 gathering nodes mirror (server wins;
    /// concordia-gathering-nodes.js). Real world_resource_nodes shape
    /// across the real land ids; GATHER_RANGE 12 cited from
    /// world-gathering.js; placement is seeder/editor work, labelled.
    /// cf.gear.gatheringNodes OFF.</summary>
    public static class GatheringNodes
    {
        public const float GatherRange = 12f;
        public static bool ToolCompatible(string tool, string nodeType)
        {
            switch (tool)
            {
                case "axe": return nodeType == "tree";
                case "pickaxe": case "drill":
                    return nodeType == "ore_vein" || nodeType == "stone"
                        || nodeType == "crystal" || nodeType == "fuel";
                case "sickle": return nodeType == "herb" || nodeType == "soil";
                case "hands":
                    return nodeType == "herb" || nodeType == "soil"
                        || nodeType == "spring";
                case "bucket": return nodeType == "spring" || nodeType == "soil";
                default: return false;
            }
        }
    }
}
