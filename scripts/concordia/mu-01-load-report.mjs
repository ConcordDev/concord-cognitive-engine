// MU-01 load report: LOCAL in-process TEST harness only.
// Never prod/external. Prints measured numbers + conditions;
// capacity is NOT claimed from this run.
import { runLoadBots } from "../../server/lib/concordia-load-bots.js";
const bots = Math.min(500, Number(process.argv[2] ?? 100));
const ticks = Math.min(200, Number(process.argv[3] ?? 20));
console.log(JSON.stringify(runLoadBots({ bots, ticks, seed: 1 }), null, 2));
