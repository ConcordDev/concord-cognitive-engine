/**
 * Engine entry — calculix (SXE-07, CalculiX FEA).
 *
 * Registered on import via engines/entries/index.js. The
 * framework resolves this lane's driver-env Python; the
 * kernel it runs shells out to `ccx` on PATH (provisioned
 * alongside the env on a host). GPL-2: CalculiX stays
 * across the process boundary — linkMode "process" is the
 * manifest rule for GPL engines, and nothing of CalculiX
 * is imported or linked by this code.
 *
 * Licence re-read from the pinned release (CalculiX 2.23,
 * GPL-2.0-only) at registration time, 2026-11-18.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineEngine } from "../manifest.js";

const KERNEL = join(dirname(fileURLToPath(import.meta.url)), "..", "kernels", "kernel-calculix.py");

defineEngine({
  id: "calculix",
  version: "2.23",
  licence: "GPL-2.0-only",
  linkMode: "process",
  envVar: "CONKAY_ENGINE_CALCULIX_BIN",
  defaultPath: "/opt/concord-engines/calculix/bin/python",
  healthOp: "health",
  ops: ["health", "tension", "cantilever", "assembly"],
  kernel: KERNEL,
  installHint:
    "CalculiX not provisioned on this host: provision the calculix driver env (with cadquery-ocp, gmsh and numpy for whole assemblies) plus ccx at /opt/concord-engines/calculix (see docs/conkay/engines-provisioning.md). Until then structural FEA tiers are NOT_COMPUTED engine_unavailable:calculix.",
  footprint: { diskMb: 128, memoryMb: 512, threads: 4 },
  timeoutMs: 300_000,
  opSchemas: {
    health: {
      request: {},
      result: {
        stress: "number", stressExact: "number", deflection: "number",
        deflectionExact: "number", maxRelError: "number",
        assemblyReady: "boolean", assemblyMissingModules: "array",
      },
    },
    tension: {
      request: {},
      result: {
        stress: "number", stressExact: "number", deflection: "number",
        deflectionExact: "number", maxRelError: "number",
      },
    },
    cantilever: {
      request: {
        length: "number", height: "number", load: "number",
        e: "number", nu: "number", nx: "number",
      },
      result: { tipDeflection: "number", beamTheory: "number", relDeviation: "number" },
    },
    // A whole build as one welded solid; `rev` is the hash of its kernel module, so a changed kernel is a new run.
    assembly: {
      request: { parts: "array", joints: "array", cases: "array", supported: "array", rev: "string" },
      result: { cases: "array", elements: "number", nodes: "number" },
    },
  },
});
