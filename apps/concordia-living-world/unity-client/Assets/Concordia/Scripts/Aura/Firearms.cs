
namespace Concordia.Aura
{
    /// <summary>SY-C36 firearms mirror (server wins;
    /// concordia-firearms.js). Creative design label+licence required;
    /// ammo/reload state; SY-C25 ballistics reused server-side.
    /// cf.combat.firearms OFF.</summary>
    public static class Firearms
    {
        public static bool CanFire(int inMagazine, long reloadingUntilMs, long nowMs) =>
            inMagazine > 0 && (reloadingUntilMs < 0 || nowMs >= reloadingUntilMs);
        public static int ReloadMove(int capacity, int inMagazine, int reserve)
        {
            int room = capacity - inMagazine;
            if (room <= 0 || reserve <= 0) return 0;
            return room < reserve ? room : reserve;
        }
    }
}
