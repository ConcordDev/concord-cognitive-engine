using System;
using System.Collections.Generic;
using UnityEngine;

namespace Concordia.Aura
{
    /// <summary>
    /// Concordia Aura composition: the client consumer for integrated Aura
    /// systems. Phase files (ConcordiaAuraComposition.PhaseN.cs) register
    /// descriptors whose Probe actually invokes the class behaviour/constant;
    /// this core is consumed on ConcordClient hello (OnHello) and by
    /// ConcordiaHUD (debug line + EnsurePanels). A descriptor whose flag is
    /// off is never probed: flag-off = legacy client behaviour unchanged.
    /// Library-by-design classes are listed with Library=true and are only
    /// described, never presented as gameplay.
    /// </summary>
    public static partial class ConcordiaAuraComposition
    {
        public struct Descriptor
        {
            public string Ticket;
            public string Flag;
            public Type SystemType;
            public Func<object> Probe;
            public string Consumer;
            public bool Library;
        }

        public static string LastSnapshotLine { get; private set; } = "";
        public static int LastEnabledCount { get; private set; }
        public static int LastRegisteredCount { get; private set; }

        static partial void AddPhase1(List<Descriptor> systems);
        static partial void AddPhase2(List<Descriptor> systems);
        static partial void AddPhase3(List<Descriptor> systems);
        static partial void AddPhase4(List<Descriptor> systems);
        // Phase 2: flag-gated vendor/storefront refresh after hello flags
        // are applied (post-auth); elided if the Phase 2 file is absent.
        static partial void RefreshPanelsOnHello();

        public static List<Descriptor> All()
        {
            var systems = new List<Descriptor>();
            AddPhase1(systems);
            AddPhase2(systems);
            AddPhase3(systems);
            AddPhase4(systems);
            return systems;
        }

        /// <summary>Probe every enabled non-library system once. Returns a
        /// HUD-safe one-line summary; per-system failures are named in the
        /// line count, never thrown into the hello path.</summary>
        public static string OnHello()
        {
            var systems = All();
            LastRegisteredCount = systems.Count;
            var enabled = 0;
            var failed = 0;
            foreach (var s in systems)
            {
                if (s.Library) continue;
                if (string.IsNullOrEmpty(s.Flag) || !ConcordiaFlags.On(s.Flag)) continue;
                enabled++;
                try { s.Probe?.Invoke(); }
                catch { failed++; }
            }
            LastEnabledCount = enabled;
            LastSnapshotLine = "aura " + enabled + "/" + systems.Count + " systems on"
                + (failed > 0 ? " (" + failed + " probe-failed)" : "");
            RefreshPanelsOnHello();
            return LastSnapshotLine;
        }

        /// <summary>Flag-gated panel wiring consumed from ConcordiaHUD.Awake:
        /// vendor/storefront panels exist only when their flags are on.</summary>
        public static void EnsurePanels(GameObject host)
        {
            if (host == null) return;
            if (ConcordiaFlags.On(ConcordiaFlags.EconVendors)
                && host.GetComponent<VendorPanel>() == null)
                host.AddComponent<VendorPanel>();
            if (ConcordiaFlags.On(ConcordiaFlags.EconStores)
                && host.GetComponent<StorefrontPanel>() == null)
                host.AddComponent<StorefrontPanel>();
        }
    }
}
