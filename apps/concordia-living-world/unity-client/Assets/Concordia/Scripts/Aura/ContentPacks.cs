
namespace Concordia.Aura
{
    /// <summary>SY-01 content packs mirror (server wins;
    /// concordia-content-packs.js). Registry validates real
    /// GameplayCore/content packs; missing named honest, never
    /// fabricated. cf.core.contentPacks OFF.</summary>
    public static class ContentPacks
    {
        public static bool ValidManifest(string id, int version,
            int fileCount) =>
            !string.IsNullOrWhiteSpace(id) && version >= 1 && fileCount > 0;
    }
}
