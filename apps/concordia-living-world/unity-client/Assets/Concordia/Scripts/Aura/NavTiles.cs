
namespace Concordia.Aura
{
    /// <summary>WF-08 Per-tile NavMesh mirror (server wins;
    /// concordia-nav-tiles.js). cf.world.navTiles OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class NavTiles
    {

        public const int TileSizeM = 512; // WF-03 mirror
        public const bool Baked = false; // graph only; never claim a NavMesh here
        public const string Bake = "proof-blocked-editor";

    }
}
