
namespace Concordia.Aura
{
    /// <summary>CP-06 Organic placement tables (125) mirror (server wins;
    /// concordia-organic-placement.js). cf.hub.organicPlacement OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class OrganicPlacement
    {

        public const int CensusTotal = 125;
        public const int CensusRuled = 104;
        public const int CensusReasoned = 21;
        public static uint StemSeed(string stem)
        {
            uint h = 0x811c9dc5u;
            foreach (char c in stem) { h ^= c; h *= 0x01000193u; }
            return h;
        }
    }
}
