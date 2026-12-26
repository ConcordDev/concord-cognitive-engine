
using System.Collections.Generic;

namespace Concordia.Aura
{
    /// <summary>
    /// SY-C02 one hit per target per swing (client prediction
    /// mirror of server/lib/concordia-swing-registry.js): a swing
    /// id lands at most one accepted hit per target; repeats are
    /// idempotent duplicate rejections. Behind
    /// cf.combat.oneHitPerSwing (default OFF).
    /// </summary>
    public sealed class SwingHitRegistry
    {
        readonly Dictionary<string, HashSet<string>> _swings =
            new Dictionary<string, HashSet<string>>();
        readonly Dictionary<string, long> _startedAtMs =
            new Dictionary<string, long>();
        public long TtlMs = 2000;

        public int Size { get { return _swings.Count; } }

        /// <summary>Idempotent: re-beginning an open swing is ok.</summary>
        public bool BeginSwing(string swingId, long nowMs)
        {
            if (string.IsNullOrEmpty(swingId)) return false;
            if (_swings.ContainsKey(swingId)) return true;
            _swings[swingId] = new HashSet<string>();
            _startedAtMs[swingId] = nowMs;
            return true;
        }

        /// <summary>Null when accepted, else the rejection reason
        /// (same strings as the server registry).</summary>
        public string RegisterHit(string swingId, string targetId, long nowMs)
        {
            if (string.IsNullOrEmpty(swingId)) return "invalid-swing-id";
            if (string.IsNullOrEmpty(targetId)) return "invalid-target-id";
            HashSet<string> targets;
            if (!_swings.TryGetValue(swingId, out targets)) return "unknown-swing";
            if (nowMs - _startedAtMs[swingId] > TtlMs) return "expired-swing";
            if (targets.Contains(targetId)) return "duplicate-hit";
            targets.Add(targetId);
            return null;
        }

        public bool EndSwing(string swingId)
        {
            _startedAtMs.Remove(swingId);
            return _swings.Remove(swingId);
        }
    }
}
