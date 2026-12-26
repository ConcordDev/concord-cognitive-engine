
// PF-04 WebGPU spike: detection + fallback only. Capability is
// read from an injected environment (browser navigator in the
// client, fakes in tests — labelled TEST). Absence or adapter
// failure falls back to the PF-02 Q-Web2 profile; detection never
// throws into boot. The spike report records capability facts
// only: every perf field is NOT MEASURED, no fps/ms is invented.
// Real-device verification is editor/runner work,
// proof-blocked-editor/runner. Behind cf.perf.webgpuSpike (OFF).
export function detectWebGpu(env = {}) {
  const gpu = env?.navigator?.gpu;
  if (!gpu) {return { webgpu: false, reason: "navigator.gpu absent",
    profile: "Q-Web2", fallback: true };}
  if (typeof gpu.requestAdapter !== "function")
    {return { webgpu: false, reason: "navigator.gpu without requestAdapter",
      profile: "Q-Web2", fallback: true };}
  return { webgpu: "adapter-unrequested", reason: "navigator.gpu present",
    profile: "Q-WebGPU", fallback: false };
}
export async function probeWebGpuAdapter(env = {}) {
  const detected = detectWebGpu(env);
  if (detected.webgpu !== "adapter-unrequested") return detected;
  try {
    const adapter = await env.navigator.gpu.requestAdapter();
    if (!adapter) {return { webgpu: false, reason: "requestAdapter returned null",
      profile: "Q-Web2", fallback: true };}
    return { webgpu: true, reason: "adapter acquired",
      profile: "Q-WebGPU", fallback: false,
      adapterInfo: adapter.info ? { vendor: adapter.info.vendor ?? null,
        architecture: adapter.info.architecture ?? null } : null };
  } catch (e) {
    return { webgpu: false, reason: `requestAdapter failed: ${e?.message || e}`,
      profile: "Q-Web2", fallback: true };
  }
}
export function spikeReport(detection) {
  return { kind: "pf-04-webgpu-spike-report/v1", detection,
    perf: { fps: "NOT MEASURED", frameMs: "NOT MEASURED",
      note: "capability spike only; PF-01 measures perf on real devices" },
    proof: "proof-blocked-editor/runner (real browser/device verification)" };
}
