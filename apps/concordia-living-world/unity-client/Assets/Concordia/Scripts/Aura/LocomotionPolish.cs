using UnityEngine;
using Concordia.GameplayCore.Movement;

namespace Concordia.Aura
{
    /// <summary>
    /// Locomotion polish for land slice L5 (MST-W3-11 P0-13): the canonical gait
    /// model that drives the ConcordiaLocomotion controller's Speed / Grounded
    /// parameters from a kernel snapshot.
    ///
    /// The gait thresholds are the slice's asserted contract — 0 / 5.2 / 6.65 / 8.1:
    /// idle at rest, walk at the tuning's walk speed, sprint at the tuning's sprint
    /// speed, and the walk-to-sprint blend midpoint exactly halfway between them.
    /// WalkThreshold and SprintThreshold are LocomotionTuning's walkSpeed and
    /// sprintSpeed by construction, and L0Ual1SequenceProofTest pins all four
    /// values plus the tuning agreement, so the polish can never drift from the
    /// movement tuning it polishes.
    ///
    /// Gated by the cf.anim.locomotionPolish flag: while disabled, Apply is a
    /// no-op and the Animator keeps whatever another driver last set.
    /// </summary>
    public static class LocomotionPolish
    {
        /// <summary>The feature flag this polish ships under (P0-13).</summary>
        public const string FlagName = "cf.anim.locomotionPolish";

        /// <summary>The cf.anim.locomotionPolish flag, read through the
        /// ConcordiaFlags registry (P0-20 supersedes this slice's local stub):
        /// on by default; a server-advertised hello value overrides.</summary>
        public static bool Enabled => ConcordiaFlags.On(FlagName);

        /// <summary>Planar speed at and below which the gait is idle.</summary>
        public const float IdleThreshold = 0f;

        /// <summary>Full walk speed — LocomotionTuning.walkSpeed.</summary>
        public const float WalkThreshold = 5.2f;

        /// <summary>Midpoint of the walk-to-sprint blend band: (5.2 + 8.1) / 2.</summary>
        public const float BlendMidpoint = 6.65f;

        /// <summary>Full sprint speed — LocomotionTuning.sprintSpeed.</summary>
        public const float SprintThreshold = 8.1f;

        /// <summary>The gait band a planar speed falls in.</summary>
        public enum Gait { Idle, Walk, Run, Sprint }

        /// <summary>Classifies a planar speed against the asserted thresholds:
        /// at rest is Idle, up to walk speed is Walk, the blend band above walk
        /// speed is Run, and sprint speed and beyond is Sprint.</summary>
        public static Gait Classify(float planarSpeed)
        {
            if (planarSpeed <= IdleThreshold) return Gait.Idle;
            if (planarSpeed <= WalkThreshold) return Gait.Walk;
            if (planarSpeed < SprintThreshold) return Gait.Run;
            return Gait.Sprint;
        }

        /// <summary>Position inside the walk-to-sprint blend band, 0 at walk speed
        /// and 1 at sprint speed; BlendMidpoint maps to exactly 0.5. Speeds outside
        /// the band clamp to its ends.</summary>
        public static float BlendWeight(float planarSpeed)
        {
            return Mathf.Clamp01((planarSpeed - WalkThreshold) / (SprintThreshold - WalkThreshold));
        }

        /// <summary>Planar (XZ) speed of a snapshot velocity — the value the
        /// controller's Speed parameter carries.</summary>
        public static float PlanarSpeed(LocomotionSnapshot snapshot)
        {
            var velocity = snapshot.Velocity;
            return new Vector2(velocity.x, velocity.z).magnitude;
        }

        /// <summary>Drives the controller's Speed and Grounded parameters from a
        /// kernel snapshot. No-op while the flag is off or no Animator is bound.</summary>
        public static void Apply(LocomotionSnapshot snapshot, Animator animator)
        {
            if (!Enabled || !animator) return;
            animator.SetFloat("Speed", PlanarSpeed(snapshot));
            animator.SetBool("Grounded", snapshot.Grounded);
        }
    }
}
