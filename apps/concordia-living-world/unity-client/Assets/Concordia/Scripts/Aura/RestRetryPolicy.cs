
namespace Concordia.Aura
{
    /// <summary>SY-G05 REST retry policy mirror (server wins;
    /// concordia-rest-retry.js). no_gateway/bad_path/4xx never retry;
    /// transient failures back off (tuning-pending); POST needs an
    /// idempotency key. cf.net.restRetry OFF = single attempt.</summary>
    public static class RestRetryPolicy
    {
        public const int MaxAttemptsProposal = 3;      // tuning-pending
        public const int BaseDelayMsProposal = 500;    // tuning-pending
        public const int MaxDelayMsProposal = 8000;    // tuning-pending
        public static bool ShouldRetry(bool ok, long status, string reason,
            int attempt, string method, bool hasIdempotencyKey, out int delayMs)
        {
            delayMs = 0;
            if (ok || reason == "no_gateway" || reason == "bad_path") return false;
            bool transient = reason == "unreachable" || reason == "timeout"
                || status == 429 || status >= 500;
            if (!transient) return false;
            if (method != "GET" && method != "HEAD" && !hasIdempotencyKey) return false;
            if (attempt >= MaxAttemptsProposal) return false;
            delayMs = BaseDelayMsProposal << (attempt - 1);
            if (delayMs > MaxDelayMsProposal) delayMs = MaxDelayMsProposal;
            return true;
        }
    }
}
