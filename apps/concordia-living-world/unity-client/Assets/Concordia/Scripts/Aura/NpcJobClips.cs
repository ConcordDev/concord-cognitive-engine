
using System.Collections.Generic;

namespace Concordia.Aura
{
    /// <summary>
    /// AN-F19 NPC job animations (job:phase -> clip). Mirror of
    /// scripts/concordia/npc-job-clips.mjs mapped rows; gap jobs
    /// (woodcutter/smith/cook/sweeper work) absent = null, named
    /// in the JS map. Behind cf.anim.npcJobs (default OFF); NPC
    /// behaviour wiring editor cross-lane, feel proof-blocked-editor.
    /// </summary>
    public static class NpcJobClips
    {
        static readonly Dictionary<string, string> Clips =
            new Dictionary<string, string>
        {
            { "farmer:work", "Watering" },
            { "farmer:idle", "Breathing_Idle" },
            { "farmer:talk", "Talking" },
            { "digger:work", "Digging" },
            { "digger:idle", "Breathing_Idle" },
            { "digger:talk", "Talking" },
            { "fisher:work", "Fishing_Cast" },
            { "fisher:idle", "Fishing_Idle" },
            { "fisher:talk", "Talking" },
            { "scribe:work", "Writing" },
            { "scribe:idle", "Sitting_Idle_Chair" },
            { "scribe:talk", "Talking" },
            { "clerk:work", "Typing" },
            { "clerk:idle", "Sitting_Idle_Chair" },
            { "clerk:talk", "Talking" },
            { "merchant:work", "Pointing_Gesture" },
            { "merchant:idle", "Breathing_Idle" },
            { "merchant:talk", "Talking" },
            { "guard:work", "Sword_And_Shield_Block_Idle" },
            { "guard:idle", "Sword_And_Shield_Block_Idle" },
            { "guard:talk", "Talking" },
            { "musician:work", "Guitar_Playing" },
            { "musician:idle", "Breathing_Idle" },
            { "musician:talk", "Talking" },
            { "porter:work", "Lifting_Object" },
            { "porter:idle", "Breathing_Idle" },
            { "porter:talk", "Talking" },
            { "hauler:work", "Pushing" },
            { "hauler:idle", "Breathing_Idle" },
            { "hauler:talk", "Talking" },
            { "driver:work", "Driving" },
            { "driver:idle", "Sitting_Idle_Chair" },
            { "driver:talk", "Talking" },
            { "woodcutter:idle", "Breathing_Idle" },
            { "woodcutter:talk", "Talking" },
            { "smith:idle", "Breathing_Idle" },
            { "smith:talk", "Talking" },
            { "cook:idle", "Breathing_Idle" },
            { "cook:talk", "Talking" },
            { "sweeper:idle", "Breathing_Idle" },
            { "sweeper:talk", "Talking" },
        };

        public static string ClipFor(string job, string phase)
        {
            string clip;
            return Clips.TryGetValue(job + ":" + phase, out clip) ? clip : null;
        }
    }
}
