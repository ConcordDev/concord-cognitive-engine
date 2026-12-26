using Concordia.Aura;

namespace Concordia
{
    /// <summary>
    /// PF-02 quality profiles (CONCORDIA_PLAN §9). Radii/budgets are the
    /// plan table verbatim; rows the plan marks *est.* stay estimates
    /// until PF-01 measures them — nothing here is a measured perf claim.
    /// L1/L2/L3 radii are plan values. L0 is the horizon layer (sentinel
    /// -1 = whole land / horizon, as plan writes "horizon" for Ultra L1).
    /// L4 (interaction) is not in the plan table: derived as L3/4 and
    /// labelled derived-proposal, to be confirmed by PF-01/PF-P07.
    /// Behind cf.quality.profiles (default OFF): flag off resolves to
    /// null = legacy behaviour unchanged, no profile applied.
    /// </summary>
    public enum QualityProfileId { Web2, WebGpu, Desktop, DesktopUltra }

    public sealed class QualityProfile
    {
        public QualityProfileId Id;
        public string Name;
        /// <summary>Detail-layer radii in metres; -1 = horizon/whole land.</summary>
        public float L0RadiusM, L1RadiusM, L2RadiusM, L3RadiusM, L4RadiusM;
        public int MaxRenderersInView;
        public int MaxSkinned;
        public int MaxRealtimePointLights;
        /// <summary>Heap cap bytes; 0 = not applicable (desktop).</summary>
        public long HeapCapBytes;
        /// <summary>Initial download cap bytes; 0 = per-land packs / n/a.</summary>
        public long InitialDownloadCapBytes;
        public bool WebGpu;
        public bool ForwardPlus;
        /// <summary>True where plan values are estimates awaiting PF-01.</summary>
        public bool EstimatesPendingMeasurement;
    }

    public static class QualityProfiles
    {
        public const float Horizon = -1f;
        const long MB = 1024L * 1024L;

        // Plan §9: Q-Web2 L3 60m est / L2 250m est / L1 1km est, <400
        // renderers, 20-30 skinned (cap 30), <=8 point lights (bible),
        // heap <=1.6 of 2 GB est, initial download <=80 MB est.
        // Q-WebGPU L3 100 / L2 400 / L1 1.5km, ~800 renderers est, 40
        // skinned est, 16 lights est. Q-Desktop L3 200 / L2 800 / L1 3km,
        // 3000+ renderers est (cap recorded as 3000 floor, see note),
        // 60-100 skinned (cap 100), Forward+ 64 lights est.
        // Q-Desktop-Ultra L3 300 / L2 1.2km / L1 horizon; renderer/skinned/
        // light budgets are "more" in the plan = UNSET here (0), never
        // invented numbers.
        public static readonly QualityProfile[] All =
        {
            Make(QualityProfileId.Web2, "Q-Web2", 1000f, 250f, 60f,
                400, 30, 8, 1638L * MB, 80L * MB, false, false),
            Make(QualityProfileId.WebGpu, "Q-WebGPU", 1500f, 400f, 100f,
                800, 40, 16, 1638L * MB, 80L * MB, true, false),
            Make(QualityProfileId.Desktop, "Q-Desktop", 3000f, 800f, 200f,
                3000, 100, 64, 0, 0, false, true),
            Make(QualityProfileId.DesktopUltra, "Q-Desktop-Ultra", Horizon, 1200f, 300f,
                0, 0, 0, 0, 0, false, true),
        };

        static QualityProfile Make(QualityProfileId id, string name,
            float l1, float l2, float l3, int renderers, int skinned, int lights,
            long heap, long download, bool webGpu, bool forwardPlus) =>
            new QualityProfile
            {
                Id = id, Name = name,
                L0RadiusM = Horizon, L1RadiusM = l1, L2RadiusM = l2, L3RadiusM = l3,
                L4RadiusM = l3 / 4f, // derived-proposal, PF-01 to confirm
                MaxRenderersInView = renderers, MaxSkinned = skinned,
                MaxRealtimePointLights = lights, HeapCapBytes = heap,
                InitialDownloadCapBytes = download, WebGpu = webGpu,
                ForwardPlus = forwardPlus, EstimatesPendingMeasurement = true,
            };

        public static QualityProfile Of(QualityProfileId id)
        {
            foreach (var p in All) if (p.Id == id) return p;
            return null;
        }

        /// <summary>Resolve the active profile. Flag off (default) returns
        /// null: legacy radii/URP settings stand, nothing changes. When on,
        /// an explicit operator choice wins; otherwise platform decides:
        /// WebGL+WebGPU -> Q-WebGPU, WebGL -> Q-Web2, desktop -> Q-Desktop
        /// (Ultra is never auto-selected; it is an explicit choice).</summary>
        public static QualityProfile Resolve(bool isWebGl, bool webGpuAvailable,
            QualityProfileId? explicitChoice = null)
        {
            if (!ConcordiaFlags.On(ConcordiaFlags.QualityProfiles)) return null;
            if (explicitChoice.HasValue) return Of(explicitChoice.Value);
            if (isWebGl) return Of(webGpuAvailable ? QualityProfileId.WebGpu : QualityProfileId.Web2);
            return Of(QualityProfileId.Desktop);
        }

        /// <summary>Detail layer for a distance under a profile:
        /// 4 = interaction … 0 = horizon. Radii are inclusive.</summary>
        public static int LayerAt(QualityProfile p, float distanceM)
        {
            if (p == null || distanceM < 0f) return 0;
            if (distanceM <= p.L4RadiusM) return 4;
            if (distanceM <= p.L3RadiusM) return 3;
            if (distanceM <= p.L2RadiusM) return 2;
            if (p.L1RadiusM == Horizon || distanceM <= p.L1RadiusM) return 1;
            return 0;
        }
    }
}
