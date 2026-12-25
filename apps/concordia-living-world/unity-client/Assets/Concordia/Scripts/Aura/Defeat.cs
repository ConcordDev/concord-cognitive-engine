
namespace Concordia.Aura
{
    /// <summary>AD-A13 defeat mirror (server wins;
    /// concordia-defeat.js). Client claim = pending only; defeated
    /// only on server confirmation; respawn anchor is the P0-23
    /// player-state shape or the named canon_spawn fallback.
    /// cf.quest.defeat OFF.</summary>
    public sealed class Defeat
    {
        public string Phase { get; private set; } = "alive";
        public void Claim()
        {
            if (Phase == "alive") Phase = "defeat-pending";
        }
        public bool ServerConfirm(double? serverHp, bool hasConfirmEvent)
        {
            if (Phase == "defeated") return true;
            if (serverHp.HasValue && serverHp.Value > 0)
            { Phase = "alive"; return false; }
            bool confirmed = (serverHp.HasValue && serverHp.Value <= 0)
                || hasConfirmEvent;
            if (!confirmed) return false;
            Phase = "defeated"; return true;
        }
    }
}
