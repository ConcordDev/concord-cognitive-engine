
namespace Concordia.Aura
{
    /// <summary>SY-C05 weapon switching mirror (server wins;
    /// concordia-weapon-switch.js). Duration tuning-pending.
    /// SY-C04 editor presentation labelled dep. cf.combat.weaponSwitch OFF.</summary>
    public sealed class WeaponSwitch
    {
        public const float SwitchMsProposal = 450f; // tuning-pending
        public bool Switching { get; private set; }
        public string EquippedId { get; private set; }
        string _pendingId; float _completesAtMs;
        public WeaponSwitch(string equippedId) { EquippedId = equippedId; }
        public bool Begin(string itemId, float nowMs)
        {
            if (Switching || itemId == EquippedId) return false;
            Switching = true; _pendingId = itemId;
            _completesAtMs = nowMs + SwitchMsProposal; return true;
        }
        public bool Tick(float nowMs)
        {
            if (!Switching || nowMs < _completesAtMs) return false;
            EquippedId = _pendingId; _pendingId = null; Switching = false;
            return true;
        }
        public void Cancel() { Switching = false; _pendingId = null; }
    }
}
