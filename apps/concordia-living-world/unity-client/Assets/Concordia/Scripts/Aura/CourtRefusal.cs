
namespace Concordia.Aura
{
    /// <summary>SY-C18 Court refusal mirror (server enforces;
    /// concordia-court-refusal.js). Flower Law: no live steel in
    /// the Court except the Arena. Client mirror is presentation
    /// only — server refusal wins. cf.combat.courtRefusal OFF.</summary>
    public static class CourtRefusal
    {
        public static bool Refused(bool flowerLaw, bool inArena)
        {
            return flowerLaw && !inArena;
        }
    }
}
