// Concord Code hooks for the cockpit pump (lib/cockpit/pump.js).
// The lane runtime (CC-PL-09) sweeps claims, reconciles finished runs, forms
// held batches and starts one code_ticket cockpit run per admitted ticket.
// It runs only while ALL of these are on (each defaults off):
//   CONCORD_COCKPIT_RUNS  - the pump itself starts (startCockpitPump)
//   CONCORD_CODE_PIPELINE + CONCORD_CODE_LANES - laneTick is not "disabled"
// With any of them off the hook is a no-op; it never throws into the pump.
import { createRun } from "../cockpit/run-store.js";
import { lanePumpHook } from "./lanes.js";

/** @returns {Array<(a:{db:object, now:number})=>unknown>} */
export function concordCodePumpHooks({ env = process.env, createRunImpl = createRun } = {}) {
  return [lanePumpHook({ createRun: createRunImpl, env })];
}
