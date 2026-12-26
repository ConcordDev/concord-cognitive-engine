
namespace Concordia.Aura
{
    /// <summary>MU-01 Load bots + capacity numbers mirror (server wins;
    /// concordia-load-bots.js). cf.net.loadBots OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class LoadBots
    {
        public const int MaxBots = 500; // local TEST harness cap
        public const int MaxTicks = 200;
        public const string Scope =
            "local in-process TEST harness only; never prod/external";
    }
}
