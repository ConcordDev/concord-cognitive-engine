namespace Concordia.Aura
{
    /// <summary>
    /// AN-F07 swim. Pure resolver. Real Mixamo manifest clips:
    /// Treading_Water (idle tread) and Swimming_To_Edge (exit/climb-out).
    /// There is NO swim-forward clip in the 110-clip manifest — that gap
    /// is named (SwimForwardClip = null), never papered over by
    /// substituting Treading_Water as a stroke. Water volumes land in
    /// B11; until then ConcordiaPlayer passes inSwimVolume=false (its
    /// current hardcoded value), so this resolver is wired but honestly
    /// never triggers. Behind cf.anim.swim (default OFF). Aura Verify
    /// F-07 feel is proof-blocked-editor/runner.
    /// </summary>
    public enum SwimPhase { Dry, Treading, Swimming, ExitingToEdge }

    public static class SwimAnimState
    {
        public const string TreadClip = "Treading_Water";
        public const string ExitClip = "Swimming_To_Edge";
        /// <summary>Missing from the Mixamo 110 manifest — honest null.
        /// Source route: UAL2/generator (AN-03/AN-04, Q9) or a future
        /// Mixamo pull; until then Swimming phase logs clip=null.</summary>
        public const string SwimForwardClip = null;
        public const float MoveThresholdMps = 0.15f;

        /// <param name="inSwimVolume">Body is inside a water volume
        /// (B11 volumes; false everywhere today).</param>
        /// <param name="atEdge">Near a climb-out edge while in water.</param>
        public static SwimPhase Resolve(bool inSwimVolume, bool atEdge,
            float planarSpeedMps)
        {
            if (!inSwimVolume) return SwimPhase.Dry;
            if (atEdge) return SwimPhase.ExitingToEdge;
            return planarSpeedMps > MoveThresholdMps
                ? SwimPhase.Swimming : SwimPhase.Treading;
        }

        public static string ClipFor(SwimPhase phase)
        {
            switch (phase)
            {
                case SwimPhase.Treading: return TreadClip;
                case SwimPhase.ExitingToEdge: return ExitClip;
                case SwimPhase.Swimming: return SwimForwardClip; // null: named gap
                default: return null;
            }
        }
    }
}
