
namespace Concordia.Aura
{
    /// <summary>AD-A04 quest giver markers mirror (server wins;
    /// concordia-quest-givers.js). Available only when the quest is
    /// not accepted/completed; no giver = no marker; turn-in has no
    /// data source and is never marked. cf.quest.giverMarkers OFF.</summary>
    public static class QuestGivers
    {
        public static string MarkerFor(string giverNpcId, string playerStatus)
        {
            if (string.IsNullOrEmpty(giverNpcId)) return null;
            if (playerStatus == "active" || playerStatus == "completed"
                || playerStatus == "rewarded") return null;
            return "available";
        }
    }
}
