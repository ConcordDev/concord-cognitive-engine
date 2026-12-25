using System.Globalization;

namespace Concordia.Aura
{
    /// <summary>
    /// PF-01 measured baselines — probe sample + log-line format. The
    /// sampler itself (fps/renderers/skinned/lights/draw calls/heap
    /// from Unity stats) runs in a player/editor on the measurement
    /// machine; this pure formatter/parser pair is the contract the
    /// headless harness (scripts/concordia/perf-baseline.mjs) reads.
    /// Behind cf.perf.probe (default OFF). No number is ever defaulted:
    /// a missing field formats as "na" and parses back as null, so an
    /// unmeasured baseline can never masquerade as a measurement.
    /// </summary>
    public struct PerfSample
    {
        public string Surface;   // e.g. chrome-m2, chrome-windows, desktop-player, editor
        public string Profile;   // Q-Web2 / Q-WebGPU / Q-Desktop / Q-Desktop-Ultra
        public string BuildSha;
        public float? Fps;
        public int? Renderers;
        public int? Skinned;
        public int? RealtimePointLights;
        public int? DrawCalls;
        public long? HeapBytes;
    }

    public static class PerfProbe
    {
        public const string Prefix = "[PerfProbe]";

        public static string Format(PerfSample s)
        {
            return Prefix +
                " surface=" + (s.Surface ?? "na") +
                " profile=" + (s.Profile ?? "na") +
                " build=" + (s.BuildSha ?? "na") +
                " fps=" + Num(s.Fps) +
                " renderers=" + Num(s.Renderers) +
                " skinned=" + Num(s.Skinned) +
                " lights=" + Num(s.RealtimePointLights) +
                " drawCalls=" + Num(s.DrawCalls) +
                " heapBytes=" + Num(s.HeapBytes);
        }

        static string Num(float? v) => v.HasValue
            ? v.Value.ToString("0.0", CultureInfo.InvariantCulture) : "na";
        static string Num(int? v) => v.HasValue
            ? v.Value.ToString(CultureInfo.InvariantCulture) : "na";
        static string Num(long? v) => v.HasValue
            ? v.Value.ToString(CultureInfo.InvariantCulture) : "na";
    }
}
