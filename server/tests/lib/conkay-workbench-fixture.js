// server/tests/lib/conkay-workbench-fixture.js
//
// The screening car shared by the Workbench test files (conkay-workbench*.test.js): one evaluator (no CAD
// kernel) and a fresh DesignConversation per call. The Workbench tests are split across files because each
// conversation runs the full car evaluation (~16 s of frame FE on one CPU), and the whole set in one file ran
// past the runner's per-file timeout (300 s in the parallel suite, 180 s on the CI re-run). No test was dropped
// or changed in the split.

import { orchestrate, carEvaluator } from "../../lib/conkay/chat/orchestrator.js";
import { REPAIR_RULES } from "../../lib/conkay/chat/repair-rules.js";
import { DesignConversation } from "../../lib/conkay/chat/what-if.js";
import { carAcceptanceAsync } from "../../lib/conkay/compiler/car-from-library.js";

export const evaluate = carEvaluator({ carAcceptanceAsync, cadBody: false });
export const REQ140 = { topSpeedMs: 140 * 0.44704, seats: 4, massMaxKg: null };

export async function conversation(speedMph = 140) {
  const run = await orchestrate({ evaluate, rules: REPAIR_RULES, initialState: { brief: `Design a car that can go ${speedMph} mph, seats 4 people.`, fuelType: "electric", tailExtensionM: 0.22 } });
  return new DesignConversation({ evaluate, rules: REPAIR_RULES, requirements: { ...REQ140, topSpeedMs: speedMph * 0.44704 }, state: run.state, final: run.final });
}
