/**
 * Engine entry — cantera (Cantera reacting-flow chemistry).
 *
 * Registered on import; server/lib/conkay/engines/entries/index.js
 * is the single import point. The id matches select.js, which
 * already declares three solver tiers against engineId "cantera"
 * (chem.equilibrium, chem.ignition, chem.flameSpeed) with basis
 * "cantera has no manifest entry" — this entry is what makes those
 * tiers' manifested flag and availability probe real. The "binary"
 * the SXE-00 framework resolves is this engine's driver-env Python:
 * the env exists only when the engine is provisioned on a host, so
 * presence tracks provisioning.
 *
 * The chemistry solvers keep driving chem/cantera_kernel.py through
 * chem/cantera.js (CONKAY_CANTERA_PYTHON / CONKAY_OCC_PYTHON /
 * the project venv server/.venv/conkay/cad-occ); this entry does not
 * reroute them. The
 * engine kernel delegates to that same chem kernel, so both faces
 * compute with the same validated code. A host provisions this
 * engine by installing cantera into a driver env at
 * /opt/concord-engines/cantera or pointing
 * CONKAY_ENGINE_CANTERA_BIN at a Python that has it — see
 * docs/conkay/engines-provisioning.md.
 *
 * Licence as catalogued for the pinned release (Cantera 3.2.0,
 * BSD-3-Clause) at registration time, 2026-12-20: imported only
 * inside the child kernel process.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineEngine } from "../manifest.js";

const KERNEL = join(dirname(fileURLToPath(import.meta.url)), "..", "kernels", "kernel-cantera.py");

defineEngine({
  id: "cantera",
  version: "3.2.0",
  licence: "BSD-3-Clause",
  linkMode: "process",
  envVar: "CONKAY_ENGINE_CANTERA_BIN",
  defaultPath: "/opt/concord-engines/cantera/bin/python",
  healthOp: "health",
  ops: ["health", "equilibrium", "ignition", "flame-speed"],
  kernel: KERNEL,
  installHint:
    "Cantera not provisioned on this host: provision the cantera driver env (cantera 3.2.0) at /opt/concord-engines/cantera, or set CONKAY_ENGINE_CANTERA_BIN to a Python with cantera — see docs/conkay/engines-provisioning.md. Until then chemistry tiers are NOT_COMPUTED engine_unavailable:cantera.",
  footprint: { diskMb: 512, memoryMb: 512, threads: 1 },
  timeoutMs: 300000,
  opSchemas: {
    "health": {
      request: {},
      result: { flameTemperatureK: "number", expectedK: "number", absErrorK: "number", converged: "boolean" },
    },
    "equilibrium": {
      request: { mechanism: "string", fuel: "string", phi: "number", T0: "number", P0: "number" },
      result: { ok: "boolean", T_ad: "number" },
    },
    "ignition": {
      request: { mechanism: "string", fuel: "string", phi: "number", T0: "number", P0: "number" },
      result: { ok: "boolean", ignitionDelay: "number" },
    },
    "flame-speed": {
      request: { mechanism: "string", fuel: "string", phi: "number", T0: "number", P0: "number" },
      result: { ok: "boolean", S_L: "number" },
    }
  },
});
