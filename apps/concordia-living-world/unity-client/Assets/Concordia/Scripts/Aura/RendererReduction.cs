
namespace Concordia.Aura
{
    /// <summary>PF-P08 Renderer reduction mirror (server wins;
    /// concordia-renderer-reduction.js). cf.perf.rendererReduction OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class RendererReduction
    {

        public const int Web2RendererCap = 400;
        public static int EstimatedAfter(int renderers, int saved)
        {
            return renderers - saved;
        }
        public static bool IsCandidate(int meshRefs)
        {
            return meshRefs >= 2;
        }
    }
}
