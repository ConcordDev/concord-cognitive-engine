/**
 * Engine entry — occ (OpenCascade B-rep kernel via OCP).
 *
 * Registered on import; server/lib/conkay/engines/entries/index.js
 * is the single import point. The id is "occ", not "opencascade":
 * select.js already declares five solver tiers against engineId
 * "occ" (cad.solid-check, cad.body, cad.show-solid,
 * package.tub-fit, drawing.ga) with basis "occ has no manifest
 * entry" — this entry is what makes those tiers' manifested flag
 * and availability probe real. The "binary" the SXE-00 framework
 * resolves is this engine's driver-env Python: the env exists only
 * when the engine is provisioned on a host, so presence tracks
 * provisioning.
 *
 * The CAD kernels (cad/body-kernel.js et al.) resolve their Python
 * separately (CONKAY_OCC_PYTHON, else the project venv
 * server/.venv/conkay/cad-occ) and
 * keep doing so; this entry does not reroute them. A host that
 * already has that venv provisions this engine by pointing
 * CONKAY_ENGINE_OCC_BIN at its python (or symlinking the env to
 * /opt/concord-engines/occ) — see docs/conkay/engines-provisioning.md.
 *
 * Licence: OCCT is LGPL-2.1 with the OCCT exception; the
 * cadquery-ocp bindings are Apache-2.0 (dist-info of the pinned
 * 8.0.1.1.0 install, read 2026-12-20). LGPL: process linkMode per
 * the manifest rule; OpenCascade is imported only inside the child
 * kernel process.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineEngine } from "../manifest.js";

const KERNEL = join(dirname(fileURLToPath(import.meta.url)), "..", "kernels", "kernel-opencascade.py");

defineEngine({
  id: "occ",
  version: "8.0.1.1.0",
  licence: "LGPL-2.1-only WITH OCCT-exception (cadquery-ocp bindings Apache-2.0)",
  linkMode: "process",
  envVar: "CONKAY_ENGINE_OCC_BIN",
  defaultPath: "/opt/concord-engines/occ/bin/python",
  healthOp: "health",
  ops: ["health", "measure-box"],
  kernel: KERNEL,
  installHint:
    "OpenCascade not provisioned on this host: provision the occ driver env (cadquery-ocp 8.0.1.1.0) at /opt/concord-engines/occ, or set CONKAY_ENGINE_OCC_BIN to a Python with OCP (e.g. server/.venv/conkay/cad-occ/bin/python where that venv exists) — see docs/conkay/engines-provisioning.md. Until then OCC tiers are NOT_COMPUTED engine_unavailable:occ.",
  footprint: { diskMb: 1024, memoryMb: 1024, threads: 2 },
  timeoutMs: 300000,
  opSchemas: {
    "health": {
      request: {},
      result: { volume: "number", expectedVolume: "number", absError: "number", converged: "boolean" },
    },
    "measure-box": {
      request: { dx: "number", dy: "number", dz: "number" },
      result: { volume: "number", expectedVolume: "number", absError: "number", converged: "boolean" },
    }
  },
});
