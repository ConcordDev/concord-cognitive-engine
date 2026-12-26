namespace Concordia.Aura
{
    /// <summary>
    /// AN-F06 crouch. Pure resolver + tuning proposals. Clips are real
    /// Mixamo manifest clips: Crouch_Idle, Crouch_Walk_Forward, and
    /// Sneak_Walk for the fast crouch gait. Height/speed scales are
    /// PROPOSALS for the editor feel pass (Aura Verify F-06,
    /// proof-blocked-editor), labelled as such — not measured feel.
    /// Behind cf.anim.crouch (default OFF): flag off, capsule height
    /// and speed are exactly legacy.
    /// </summary>
    public enum CrouchPhase { Standing, CrouchIdle, CrouchWalk, SneakWalk }

    public static class CrouchAnimState
    {
        public const string IdleClip = "Crouch_Idle";
        public const string WalkClip = "Crouch_Walk_Forward";
        public const string SneakClip = "Sneak_Walk";
        /// <summary>Proposal: capsule height while crouched (fraction).</summary>
        public const float HeightScaleProposal = 0.62f;
        /// <summary>Proposal: move-speed multiplier while crouched.</summary>
        public const float SpeedScaleProposal = 0.45f;
        /// <summary>Planar speed (m/s) above which crouch reads as sneak
        /// gait instead of crouch-walk. Proposal, feel pass to confirm.</summary>
        public const float SneakSpeedThresholdMps = 2.2f;
        public const float MoveThresholdMps = 0.15f;

        /// <summary>Crouch only while grounded and the input is held;
        /// airborne or swimming bodies never crouch (AN-F05/F07 own
        /// those phases).</summary>
        public static CrouchPhase Resolve(bool crouchHeld, bool grounded,
            bool inSwimVolume, float planarSpeedMps)
        {
            if (!crouchHeld || !grounded || inSwimVolume) return CrouchPhase.Standing;
            if (planarSpeedMps <= MoveThresholdMps) return CrouchPhase.CrouchIdle;
            return planarSpeedMps > SneakSpeedThresholdMps
                ? CrouchPhase.SneakWalk : CrouchPhase.CrouchWalk;
        }

        public static string ClipFor(CrouchPhase phase)
        {
            switch (phase)
            {
                case CrouchPhase.CrouchIdle: return IdleClip;
                case CrouchPhase.CrouchWalk: return WalkClip;
                case CrouchPhase.SneakWalk: return SneakClip;
                default: return null; // standing: locomotion owns the body
            }
        }

        public static bool IsCrouched(CrouchPhase phase) => phase != CrouchPhase.Standing;
    }
}
