
namespace Concordia.Aura
{
    /// <summary>SY-C21 combat event consumer shape mirror (server
    /// records acks; concordia-combat-events.js). Ack recorded not
    /// applied — P0-14 divergence, Ramaj call.
    /// cf.combat.eventConsumer default OFF.</summary>
    public static class CombatEventConsumer
    {
        public static bool IsConsumed(string kind)
        {
            return kind == "combat:hit" || kind == "combat:kill"
                || kind == "npc:attack";
        }
    }
}
