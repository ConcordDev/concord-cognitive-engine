
namespace Concordia.Aura
{
    /// <summary>AD-A12 attend_event objective mirror (server wins;
    /// concordia-attend-event.js). cf.quest.attendEvent OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class AttendEventObjective
    {

        public static bool Attends(bool serverKnownPresence, bool inWindow)
        {
            return serverKnownPresence && inWindow;
        }
    }
}
