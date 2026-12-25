
using System.Collections.Generic;

namespace Concordia.Aura
{
    /// <summary>
    /// AN-08 magic + firearm (+archery) clip sets. Mirror of
    /// scripts/concordia/weapon-clip-sets.mjs; clips verified
    /// against the Mixamo manifest, missing verbs absent from the
    /// map (ClipFor returns null — named gaps live in the JS map /
    /// coverage tool, never substituted). Behind
    /// cf.anim.weaponSets (default OFF); playback AN-F08 cross-lane.
    /// </summary>
    public static class WeaponClipSets
    {
        static readonly Dictionary<string, string> Clips =
            new Dictionary<string, string>
        {
            { "magic:cast_1h", "Standing_1H_Cast_Spell_01" },
            { "magic:cast_2h", "Standing_2H_Cast_Spell_01" },
            { "magic:magic_attack", "Standing_2H_Magic_Attack_01" },
            { "firearm:rifle_fire", "Firing_Rifle" },
            { "firearm:rifle_aim", "Rifle_Aiming_Idle" },
            { "firearm:pistol_fire", "Shooting_Pistol" },
            { "firearm:reload", "Reloading" },
            { "archery:bow_draw", "Standing_Draw_Arrow" },
            { "archery:bow_fire", "Shooting_Arrow" },
        };

        public static string ClipFor(string set, string verb)
        {
            string clip;
            return Clips.TryGetValue(set + ":" + verb, out clip) ? clip : null;
        }
    }
}
