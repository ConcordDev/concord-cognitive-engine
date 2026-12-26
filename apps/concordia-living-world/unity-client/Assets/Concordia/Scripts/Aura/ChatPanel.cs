
namespace Concordia.Aura
{
    /// <summary>MU-M05 Chat panel (REQ-1) mirror (server wins;
    /// concordia-chat-panel.js). cf.social.chatPanel OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class ChatPanel
    {
        public static readonly string[] Channels =
            { "world", "cell", "party", "whisper" };
        public const bool ProfanityFilterPresent = false; // named absent
        public const int MaxPerMinute = 30; // tuning-pending
    }
}
