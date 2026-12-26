using System.Collections.Generic;

namespace Concordia.Aura
{
    /// <summary>
    /// AN-F17 interact/pickup/talk/repair clip mapping (C# mirror of
    /// scripts/concordia/interact-clip-map.mjs, verified against the
    /// Mixamo 110 manifest by the an-f17 pin). Missing verbs return
    /// null and are named in MissingVerbs — repair, chopping,
    /// hammering, sawing, sweeping, reading, cooking, eating have no
    /// clip in the manifest and are never substituted with neighbours.
    /// Playing these over locomotion needs AN-F08 (upper-body layer,
    /// editor cross-lane); logging the clip name is the headless half.
    /// Behind cf.anim.social (default OFF).
    /// </summary>
    public static class InteractClipMap
    {
        static readonly Dictionary<string, string> Map = new Dictionary<string, string>
        {
            { "interact", "Pointing_Gesture" },
            { "pickup", "Picking_Up" },
            { "talk", "Talking" },
            { "beckon", "Beckoning" },
            { "lift", "Lifting_Object" },
            { "push", "Pushing" },
            { "pull", "Pull_Heavy_Object" },
            { "dig", "Digging" },
            { "open_lid", "Opening_A_Lid" },
            { "water", "Watering" },
            { "fish_cast", "Fishing_Cast" },
            { "fish_idle", "Fishing_Idle" },
            { "drink", "Drinking" },
            { "write", "Writing" },
            { "type", "Typing" },
            { "sit_chair", "Sitting_Idle_Chair" },
            { "sit_floor", "Sitting_Idle_Floor" },
            { "sleep", "Sleeping_Idle" },
            { "climb_ladder", "Climbing_Ladder" },
        };

        public static readonly string[] MissingVerbs =
        {
            "repair", "chopping", "hammering", "sawing",
            "sweeping", "reading", "cooking", "eating",
        };

        /// <summary>Clip for a verb, or null when the verb has no clip
        /// in the manifest (named gap) or is unknown. Callers log the
        /// verb + clip (acceptance: each logs its clip name; a missing
        /// clip logs clip=null with the verb, never a substitute).</summary>
        public static string ClipFor(string verb)
        {
            if (string.IsNullOrEmpty(verb)) return null;
            return Map.TryGetValue(verb, out var clip) ? clip : null;
        }

        public static bool IsMissing(string verb)
        {
            foreach (var v in MissingVerbs) if (v == verb) return true;
            return false;
        }

        public static int MappedCount => Map.Count;
    }
}
