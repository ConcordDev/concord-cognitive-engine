namespace Concordia.Aura
{
    /// <summary>
    /// MU-M01 connection status HUD model. Derives the displayed state
    /// ONLY from real ConcordClient state (socket open, hello received,
    /// whether we have ever connected, the client's own LastReason).
    /// No latency figure is shown: the client measures none, and an
    /// invented number would be fake telemetry.
    ///
    /// Behind cf.mmo.hud (default OFF): flag off, the HUD draws nothing
    /// new. P0-12's closure (the live visual pass) is
    /// proof-blocked-editor; this model + EditMode tests are the
    /// headless half.
    /// </summary>
    public static class ConnectionHud
    {
        public enum State { Offline, Connecting, Connected, Reconnecting }

        public static bool Enabled => ConcordiaFlags.On(ConcordiaFlags.MmoHud);

        /// <param name="socketOpen">ConcordClient.Connected</param>
        /// <param name="ready">ConcordClient.Ready (hello received)</param>
        /// <param name="everConnected">a hello has landed at least once
        /// this session — distinguishes first connect from reconnect</param>
        public static State Derive(bool socketOpen, bool ready, bool everConnected)
        {
            if (ready) return State.Connected;
            if (socketOpen) return everConnected ? State.Reconnecting : State.Connecting;
            return everConnected ? State.Reconnecting : State.Offline;
        }

        /// <summary>Honest label: state + world when connected, the
        /// client's own reason when not. Never a fabricated metric.</summary>
        public static string Label(State state, string worldId, string lastReason)
        {
            switch (state)
            {
                case State.Connected:
                    return "● connected" + (string.IsNullOrEmpty(worldId) ? "" : " · " + worldId);
                case State.Connecting:
                    return "○ connecting…";
                case State.Reconnecting:
                    return "○ reconnecting…" + ReasonSuffix(lastReason);
                default:
                    return "○ offline" + ReasonSuffix(lastReason);
            }
        }

        static string ReasonSuffix(string lastReason) =>
            string.IsNullOrEmpty(lastReason) || lastReason == "lean_connected"
                ? "" : " (" + lastReason + ")";
    }
}
