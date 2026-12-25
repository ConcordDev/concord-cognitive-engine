using System;
using UnityEngine;

namespace Concordia
{
    /// <summary>
    /// P0-14 client half, ack side: the server's word on one NPC strike
    /// (`npc:attack` → server/lib/npc-attack.js → `npc:attack:ack`).
    ///
    /// This records the ack exactly as the server resolved it — damage,
    /// evade, kill, player hp after — and mutates NOTHING. Applying it
    /// to the player (ConcordiaPlayer.ApplyServerStrike) is P0-14's
    /// named remainder: that file diverged bidirectionally and the
    /// direction is a desk call, so until it is settled the flag
    /// cf.combat.serverAuthority stays off, Hostile resolves locally,
    /// and this record is evidence, not gameplay. Nothing here is
    /// computed or guessed locally; an unreadable ack leaves the last
    /// good record standing and says so in <see cref="LastError"/>.
    /// </summary>
    public static class ServerStrikeAck
    {
        [Serializable] class Damage { public float finalDamage; public bool isCrit; public bool blocked; }
        [Serializable] class Data
        {
            public bool ok;
            public bool evaded;
            public bool kill;
            public float finalDamage;      // evade path reports it top-level
            public Damage damageResult;    // hit path nests it
            public float playerHp;
            public float playerMaxHp;
            public string error;
            public string reason;
            public string message;
            public int status;
        }
        [Serializable] class Envelope { public Data data; }

        public static bool Has { get; private set; }
        /// <summary>SY-C19: total acks applied this session (round-trip counting).</summary>
        public static int AckCount { get; private set; }
        public static bool Ok { get; private set; }
        public static bool Evaded { get; private set; }
        public static bool Kill { get; private set; }
        public static float FinalDamage { get; private set; }
        public static bool HasPlayerHp { get; private set; }
        public static float PlayerHp { get; private set; }
        public static float PlayerMaxHp { get; private set; }
        public static string Reason { get; private set; }
        public static string LastError { get; private set; }

        /// <summary>Apply one `npc:attack:ack` frame. Returns true when the
        /// frame carried a readable ack record.</summary>
        public static bool Apply(string frameJson)
        {
            Data d = null;
            try { d = JsonUtility.FromJson<Envelope>(frameJson)?.data; }
            catch (Exception e) { LastError = e.Message; return false; }
            if (d == null) { LastError = "ack frame carried no data"; return false; }
            Has = true;
            AckCount++;
            Ok = d.ok;
            Evaded = d.evaded;
            Kill = d.kill;
            FinalDamage = d.damageResult != null ? d.damageResult.finalDamage : d.finalDamage;
            // JsonUtility maps JSON null to 0 for floats; the raw frame
            // is the only honest witness for "server sent no hp".
            HasPlayerHp = frameJson != null &&
                frameJson.IndexOf("\"playerHp\":null", StringComparison.Ordinal) < 0 &&
                frameJson.IndexOf("\"playerHp\"", StringComparison.Ordinal) >= 0;
            PlayerHp = d.playerHp;
            PlayerMaxHp = d.playerMaxHp;
            Reason = !string.IsNullOrEmpty(d.reason) ? d.reason
                : !string.IsNullOrEmpty(d.error) ? d.error : d.message;
            LastError = null;
            return true;
        }

        public static void Reset()
        {
            Has = Ok = Evaded = Kill = HasPlayerHp = false;
            AckCount = 0;
            FinalDamage = PlayerHp = PlayerMaxHp = 0f;
            Reason = LastError = null;
        }
    }
}
