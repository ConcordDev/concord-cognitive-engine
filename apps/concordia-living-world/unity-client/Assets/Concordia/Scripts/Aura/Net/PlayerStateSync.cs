using System;
using UnityEngine;

namespace Concordia
{
    /// <summary>
    /// P0-23 client half: last safe world/position over player:state.
    /// Behind cf.save.playerState (default OFF; server FF_PLAYER_STATE
    /// must also be on or the ack is flag_off and nothing is stored).
    /// Load ack with a state stands the player there; a null state
    /// (no_saved_state / corrupt_state) stands them at Canon.Spawn —
    /// the fallback the server named, never a guessed position.
    /// Save is fire-and-record: the ack is kept verbatim in LastAck.
    /// </summary>
    public static class PlayerStateSync
    {
        [Serializable] public class Pos { public float x; public float y; public float z; }
        [Serializable] public class State
        {
            public string worldId;
            public Pos position;
            public float yaw;
        }
        [Serializable] public class Ack
        {
            public bool ok;
            public string reason;
            public string fallback;
            public State state;
        }

        public static Ack LastAck { get; private set; }
        public static string LastError { get; private set; }

        public static bool Enabled =>
            Aura.ConcordiaFlags.Get(Aura.ConcordiaFlags.SavePlayerState, false);

        public static void ResetForTests() { LastAck = null; LastError = null; }

        /// <summary>Apply one player:state:ack frame. Returns true when
        /// the player was stood somewhere (saved anchor or Canon.Spawn
        /// fallback). An unreadable frame changes nothing.</summary>
        public static bool ApplyAck(string text)
        {
            Ack ack;
            try { ack = JsonUtility.FromJson<Ack>(text); }
            catch (Exception e) { LastError = e.Message; return false; }
            if (ack == null) { LastError = "empty_ack"; return false; }
            LastAck = ack;
            LastError = null;
            if (!ack.ok) return false;
            var player = ConcordiaPlayer.Live;
            if (!player) return false;
            if (ack.state?.position != null)
            {
                var p = ack.state.position;
                if (float.IsNaN(p.x) || float.IsNaN(p.y) || float.IsNaN(p.z)
                    || float.IsInfinity(p.x) || float.IsInfinity(p.y) || float.IsInfinity(p.z))
                {
                    // Server validates too; a non-finite anchor that
                    // still arrives is corrupt, not a destination.
                    player.Stand(Canon.Spawn);
                    return true;
                }
                player.Stand(new Vector3(p.x, p.y, p.z));
                player.transform.rotation = Quaternion.Euler(0f, ack.state.yaw, 0f);
                return true;
            }
            if (ack.fallback == "canon_spawn")
            {
                player.Stand(Canon.Spawn);
                return true;
            }
            return false;
        }
    }
}
