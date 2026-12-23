#!/usr/bin/env node
// Run ConKay's engines on this machine for a Concord server on another one.
//
//   CONKAY_ENGINE_RPC_TOKEN=<long random text> CONKAY_ENGINE_HOST_BIND=<this machine's private address> \
//     node server/scripts/conkay-engine-host.mjs
//
// On the Concord server set the same token and
//   CONKAY_ENGINE_RPC_URL=http://<this machine>:5077/run
//
// It answers only to the token, one job at a time. The connection itself is
// not encrypted: keep it on a private network (home network, Tailscale), never
// a public address. Default bind is this machine only.
import { createEngineHost, listEngines, resolveEngineBinary } from "../lib/conkay/engines/index.js";

const token = process.env.CONKAY_ENGINE_RPC_TOKEN;
const host = process.env.CONKAY_ENGINE_HOST_BIND || "127.0.0.1";
const port = Number(process.env.CONKAY_ENGINE_HOST_PORT || 5077);
if (!token || token.length < 24) {
  console.error("Set CONKAY_ENGINE_RPC_TOKEN to at least 24 random characters (for example: openssl rand -hex 32).");
  process.exit(1);
}
const server = createEngineHost({ token });
server.listen(port, host, () => {
  const here = listEngines().filter((e) => resolveEngineBinary(e)).map((e) => e.id);
  console.log(`ConKay engine host on ${host}:${server.address().port}: ${here.length ? here.join(", ") : "no engines installed yet"}`);
});
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => server.close(() => process.exit(0)));
