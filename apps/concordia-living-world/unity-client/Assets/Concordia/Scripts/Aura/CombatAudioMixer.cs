
namespace Concordia.Aura
{
    /// <summary>AU-P04 combat audio mixer mirror (server wins;
    /// concordia-combat-audio-mixer.js). Combat ducks ambience;
    /// mute silences all; combat clips missing-honest in tree.
    /// cf.audio.combatMixer OFF.</summary>
    public static class CombatAudioMixer
    {
        public const double DuckDbProposal = -9; // tuning-pending
        public static double AmbienceGain(double master, double ambience,
            bool ducked, bool muted) =>
            muted ? 0 : master * ambience
                * (ducked ? System.Math.Pow(10, DuckDbProposal / 20) : 1);
    }
}
