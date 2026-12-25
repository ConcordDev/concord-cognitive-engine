namespace Concordia.Aura.Combat
{
    /// <summary>
    /// SY-C19 kernel dummy round trip: send 10 dummy strikes
    /// (npc:attack) and count the server's acks. Pure tracker — the
    /// sending loop lives in ConcordiaPlayer.RunKernelDummyRoundTrip,
    /// ack parsing in ServerStrikeAck. A refusal ack (e.g. hub law)
    /// still counts as a round trip: the point is the kernel answered,
    /// not that the dummy took damage. Nothing is applied locally
    /// (P0-14 divergence call still Ramaj's); acks are recorded only.
    ///
    /// Gated by cf.combat.serverAuthority (default OFF): flag off or
    /// offline, Begin refuses and behaviour is exactly as before.
    /// Execution proof is proof-blocked-runner (no Unity on the VM);
    /// the server half is pinned headless x10 in
    /// server/tests/concordia-kernel-dummy.test.js.
    /// </summary>
    public class KernelDummyRoundTrip
    {
        public const int Target = 10;

        public bool Started { get; private set; }
        public int Sent { get; private set; }
        public int Acked { get; private set; }
        public int Refused { get; private set; }
        public int TimedOut { get; private set; }
        public string LastReason { get; private set; }

        public bool Complete => Started && Acked + TimedOut >= Target;
        public bool Passed => Complete && Acked == Target;

        /// <summary>Begin only behind the flag and while connected.</summary>
        public bool Begin(bool connected)
        {
            if (!ConcordiaFlags.On(ConcordiaFlags.CombatServerAuthority)) return false;
            if (!connected) return false;
            Started = true;
            Sent = Acked = Refused = TimedOut = 0;
            LastReason = null;
            return true;
        }

        public void NoteSent() { if (Started && Sent < Target) Sent++; }

        /// <summary>Record one ack. ok=false (refusal/error) still counts
        /// as an answered round trip, tallied separately.</summary>
        public void NoteAck(bool ok, string reason)
        {
            if (!Started || Complete) return;
            Acked++;
            if (!ok) Refused++;
            if (!string.IsNullOrEmpty(reason)) LastReason = reason;
        }

        public void NoteTimeout()
        {
            if (!Started || Complete) return;
            TimedOut++;
            LastReason = "ack_timeout";
        }

        public string Summary() => !Started
            ? "kernel dummy round trip not started (flag off or offline)"
            : "kernel dummy round trip: " + Acked + "/" + Target + " acked, " +
              Refused + " refused, " + TimedOut + " timed out" +
              (LastReason != null ? " (last: " + LastReason + ")" : "");
    }
}
