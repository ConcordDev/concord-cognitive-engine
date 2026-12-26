
namespace Concordia.Aura
{
    /// <summary>MA-11 first-launch mature notice mirror
    /// (concordia-mature-notice.js). Shown once per version, only
    /// eligible + cf.mature on; decline keeps mature off, equal
    /// prominence, no re-prompt. cf.mature.notice default OFF.</summary>
    public static class MatureNotice
    {
        public const int NoticeVersion = 1;
        public static bool ShouldShow(int storedVersion, string decision,
            bool eligible, bool flagOn)
        {
            if (!eligible || !flagOn) return false;
            return !(storedVersion >= NoticeVersion && decision != null);
        }
    }
}
