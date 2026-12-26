using System;
using System.Collections.Generic;

namespace Concordia.Aura
{
    /// <summary>
    /// Pass 2 Phase 5 descriptors: the six B6-B16 done tickets that
    /// had neither a server catalog row nor a client descriptor
    /// (sweep finding). SY-G08/SY-G09/SY-C37/WF-W02 invoke real
    /// mirror methods; AD-A27 is a const mirror (descriptor data;
    /// behaviour lives in the crime-heat catalog op); SY-06 is
    /// library asset-pipeline record, meshes honest-missing, never
    /// runtime gameplay. Server ops: concordia-integration-phase5.js.
    /// </summary>
    public static partial class ConcordiaAuraComposition
    {
        static partial void AddPhase5(List<Descriptor> systems)
        {
            systems.Add(D("SY-G08", ConcordiaFlags.GearContainers, typeof(Containers),
                () => { var c = new Containers(4); c.NoteAdded(false); return c.CanAccept(false) + "|" + c.SlotsUsed + "/" + c.Capacity; }, false));
            systems.Add(D("SY-G09", ConcordiaFlags.GearForgePanel, typeof(ForgePanel),
                () => ForgePanel.CanCraft(new[] { 2, 1 }, new[] { 2, 1 }) + "|" + ForgePanel.EmptyReason, false));
            systems.Add(D("SY-C37", ConcordiaFlags.CombatSpellcasting, typeof(Spellcasting),
                () => Spellcasting.CanCast(20.0, 18.0, 0L, 1000L), false));
            systems.Add(D("WF-W02", ConcordiaFlags.HubMetro, typeof(HubMetro),
                () => HubMetro.CentroidAxis(120.0, 10) + "|" + HubMetro.LayoutDistricts + "/" + HubMetro.LayoutBuildings, false));
            systems.Add(D("AD-A27", ConcordiaFlags.PlayCrimeHeat, typeof(CrimeHeat),
                () => CrimeHeat.HeatMax, false));
            systems.Add(D("SY-06", ConcordiaFlags.VehicleMeshPipeline, typeof(VehicleMeshPipeline),
                () => VehicleMeshPipeline.VehicleKinds + "|" + VehicleMeshPipeline.Generated, true));
        }
    }
}
