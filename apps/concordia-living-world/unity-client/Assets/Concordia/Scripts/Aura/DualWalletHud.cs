
namespace Concordia.Aura
{
    /// <summary>CI-G16 Dual wallet HUD mirror (server wins;
    /// concordia-dual-wallet-hud.js). cf.economy.dualWalletHud OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class DualWalletHud
    {

        public const bool SparksSpendableInWorld = true;
        public const bool ConcordCoinSpendableInWorld = false;
        public static bool SpendAllowed(string currency)
        {
            return currency == "sparks";
        }
    }
}
