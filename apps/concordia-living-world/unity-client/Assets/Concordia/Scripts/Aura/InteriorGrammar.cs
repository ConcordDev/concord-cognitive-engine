
namespace Concordia.Aura
{
    /// <summary>CP-INT-01 Interior room grammar S9 mirror (server wins;
    /// concordia-interior-grammar.js). cf.content.interiorGrammar OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class InteriorGrammar
    {

        public static bool Overlaps(int ax, int ay, int aw, int ad,
            int bx, int by, int bw, int bd)
        {
            return ax < bx + bw && bx < ax + aw
                && ay < by + bd && by < ay + ad;
        }
    }
}
