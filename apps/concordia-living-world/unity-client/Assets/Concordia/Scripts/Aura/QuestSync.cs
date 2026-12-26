
namespace Concordia.Aura
{
    /// <summary>AD-A05 quest sync mirror + P0-25 autosave call site
    /// (server wins; concordia-quest-sync.js). On a quest:report ack
    /// that advanced progress (autosaveTrigger "quest-step"), and only
    /// behind cf.quest.sync, fire Autosave.NotifyQuestStep — Autosave
    /// itself stays gated by cf.save.autosave, so both flags off =
    /// legacy behaviour exactly. Replay acks carry no trigger.
    /// cf.quest.sync OFF.</summary>
    public static class QuestSync
    {
        public const string QuestSyncFlag = "cf.quest.sync";
        public static bool OnAck(bool ackOk, bool already,
            string autosaveTrigger, double nowSeconds)
        {
            if (!ConcordiaFlags.On(QuestSyncFlag)) return false;
            if (!ackOk || already || autosaveTrigger != "quest-step")
                return false;
            return Concordia.Autosave.NotifyQuestStep(nowSeconds);
        }
    }
}
