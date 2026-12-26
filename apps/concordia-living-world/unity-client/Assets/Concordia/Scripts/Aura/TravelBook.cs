
namespace Concordia.Aura
{
    /// <summary>WF-W30 Discovered gates + TravelBook mirror (server wins;
    /// concordia-travel-book.js). cf.hub.travelBook OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class TravelBook
    {

        public const bool UndiscoveredHidden = true;
        public static bool CanDiscover(string worldId, string[] canon)
        {
            return System.Array.IndexOf(canon, worldId) >= 0;
        }
    }
}
