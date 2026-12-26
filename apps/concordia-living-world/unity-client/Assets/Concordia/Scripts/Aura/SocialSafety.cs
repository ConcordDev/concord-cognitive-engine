
using System.Collections.Generic;
namespace Concordia.Aura
{
    /// <summary>MA-08 report/block/mute client mirror
    /// (concordia-social-safety.js; server records win). Block hides
    /// chat+presence, mute silences chat only. Report = recorded
    /// pending, no moderation outcome claimed client-side.
    /// cf.social.reportBlockMute default OFF.</summary>
    public sealed class SocialSafety
    {
        public readonly HashSet<string> Blocked = new HashSet<string>();
        public readonly HashSet<string> Muted = new HashSet<string>();
        public bool ChatVisible(string senderId)
        { return !Blocked.Contains(senderId) && !Muted.Contains(senderId); }
        public bool PresenceVisible(string userId)
        { return !Blocked.Contains(userId); }
    }
}
