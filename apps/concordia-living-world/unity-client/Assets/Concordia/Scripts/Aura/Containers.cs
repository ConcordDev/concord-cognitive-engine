
namespace Concordia.Aura
{
    /// <summary>SY-G08 containers mirror (server wins;
    /// concordia-containers.js). Capacity is caller-supplied (no canon
    /// size invented); a full destination refuses and nothing moves.
    /// SY-G02 editor dep labelled. cf.gear.containers OFF.</summary>
    public sealed class Containers
    {
        public int Capacity { get; }
        public int SlotsUsed { get; private set; }
        public Containers(int capacity) { Capacity = capacity; }
        public bool CanAccept(bool stacksWithExisting) =>
            stacksWithExisting || SlotsUsed < Capacity;
        public void NoteAdded(bool stacked) { if (!stacked) SlotsUsed++; }
    }
}
