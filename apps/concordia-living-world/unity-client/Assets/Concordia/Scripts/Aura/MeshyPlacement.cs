
namespace Concordia.Aura
{
    /// <summary>CP-07 Meshy placement tables (66) mirror (server wins;
    /// concordia-meshy-placement.js). cf.content.meshyPlacement OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class MeshyPlacement
    {

        public static bool Placeable(string licence)
        {
            return licence != "blocked_pending";
        }
        public static int FilesFor(int assets) { return assets * 2; }
    }
}
