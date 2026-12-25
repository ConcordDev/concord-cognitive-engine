using System;
using System.Collections.Generic;

namespace Concordia
{
    /// <summary>
    /// WF-01 world scale + canonical names: the one alias map every system
    /// reads. Canonical names are Canon.cs GateDef names (code wins) plus
    /// Hub ("The Unburned Court", Canon.Get(Hub).title) and Sere (no gate;
    /// Canon.Get(Sere).title). Folders are the real Canon/ data folders.
    /// Aliases are the deprecated spellings named in CONCORDIA_PLAN §4.1 —
    /// no name is invented here; a rename beyond this table is Q12.
    /// Footprints are the plan §4.2 Phase A/B proposals (Q13 approval
    /// pending, named in bible/WORLD_SCALE.md); scale s is defined, not
    /// asserted, because canon extents are UNVERIFIED.
    /// </summary>
    public static class WorldNames
    {
        public sealed class Land
        {
            public WorldId Id;
            public string Canonical;
            public string Folder;
            public string[] Aliases;
            /// <summary>Phase A playable side, metres (plan §4.2, Q13 pending).</summary>
            public float PhaseASideM;
            /// <summary>Phase B playable side, metres (plan §4.2, Q13 pending).</summary>
            public float PhaseBSideM;
            /// <summary>Countries in Canon countries.json; Hub has cities, not countries (0).</summary>
            public int Countries;
        }

        public static readonly Land[] Lands =
        {
            new Land { Id = WorldId.Hub, Canonical = "The Unburned Court", Folder = "concordia-hub",
                Aliases = new[] { "Hub", "the Court", "Concordia Hub" }, PhaseASideM = 4000f, PhaseBSideM = 4000f, Countries = 0 },
            new Land { Id = WorldId.Cyber, Canonical = "The Grid", Folder = "cyber",
                Aliases = new[] { "Cyber" }, PhaseASideM = 2000f, PhaseBSideM = 4000f, Countries = 7 },
            new Land { Id = WorldId.Ruins, Canonical = "Sovereign Ruins", Folder = "sovereign-ruins",
                Aliases = new[] { "Ruins" }, PhaseASideM = 2000f, PhaseBSideM = 4000f, Countries = 6 },
            new Land { Id = WorldId.Fantasy, Canonical = "The Sundering", Folder = "fantasy",
                Aliases = new[] { "Fantasy" }, PhaseASideM = 2000f, PhaseBSideM = 4000f, Countries = 8 },
            new Land { Id = WorldId.Tunya, Canonical = "Tunya", Folder = "tunya",
                Aliases = new string[0], PhaseASideM = 2500f, PhaseBSideM = 4500f, Countries = 12 },
            new Land { Id = WorldId.Frontier, Canonical = "The Frontier", Folder = "concord-link-frontier",
                Aliases = new[] { "Frontier", "Concord Link Frontier" }, PhaseASideM = 2000f, PhaseBSideM = 4000f, Countries = 6 },
            new Land { Id = WorldId.Crime, Canonical = "Crime World", Folder = "crime",
                Aliases = new[] { "Crime", "Iron Coast" }, PhaseASideM = 2000f, PhaseBSideM = 4000f, Countries = 7 },
            new Land { Id = WorldId.Superhero, Canonical = "The Permanent Dawn", Folder = "superhero",
                Aliases = new[] { "Dawn", "Aegis", "Superhero" }, PhaseASideM = 2000f, PhaseBSideM = 4000f, Countries = 7 },
            new Land { Id = WorldId.Crucible, Canonical = "The Crucible", Folder = "lattice-crucible",
                Aliases = new[] { "Crucible", "Lattice Crucible" }, PhaseASideM = 1500f, PhaseBSideM = 3000f, Countries = 6 },
            new Land { Id = WorldId.Sere, Canonical = "Sere", Folder = "sere",
                Aliases = new string[0], PhaseASideM = 2000f, PhaseBSideM = 4000f, Countries = 11 },
        };

        static readonly Dictionary<string, WorldId> ByName = BuildIndex();

        static Dictionary<string, WorldId> BuildIndex()
        {
            var map = new Dictionary<string, WorldId>(StringComparer.OrdinalIgnoreCase);
            foreach (var land in Lands)
            {
                map[land.Canonical] = land.Id;
                map[land.Folder] = land.Id;
                map[land.Id.ToString()] = land.Id;
                foreach (var alias in land.Aliases) map[alias] = land.Id;
            }
            return map;
        }

        /// <summary>Resolve any canonical name, alias, folder, or WorldId
        /// spelling to its WorldId. Unknown names return false — never a
        /// guessed land.</summary>
        public static bool TryResolve(string name, out WorldId id)
        {
            id = WorldId.Hub;
            if (string.IsNullOrWhiteSpace(name)) return false;
            return ByName.TryGetValue(name.Trim(), out id);
        }

        public static Land Of(WorldId id)
        {
            foreach (var land in Lands) if (land.Id == id) return land;
            return null;
        }

        public static string CanonicalName(WorldId id) => Of(id)?.Canonical;

        /// <summary>Per-land scale s = playable_side / canon_extent (plan
        /// §4.2). Canon extents are UNVERIFIED, so s is computed only from
        /// a caller-supplied measured extent; a non-positive extent is
        /// refused (NaN), never silently replaced with 1.</summary>
        public static float Scale(WorldId id, float canonExtentM, bool phaseB = false)
        {
            var land = Of(id);
            if (land == null || !(canonExtentM > 0f)) return float.NaN;
            return (phaseB ? land.PhaseBSideM : land.PhaseASideM) / canonExtentM;
        }

        /// <summary>Total Canon countries across the nine country lands.
        /// Reconciles to 70 against the countries.json files (CP-01).</summary>
        public static int TotalCountries
        {
            get { int n = 0; foreach (var land in Lands) n += land.Countries; return n; }
        }
    }
}
