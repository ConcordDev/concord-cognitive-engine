// MU-03 pin: executes ConcordWs.jslib against a fake WebSocket (TEST)
// proving open/message/close routing, kingdom:data passthrough,
// stale-socket guard, binary-frame + send-drop named warnings; and
// structural contract vs ConcordClient.cs DllImports/OnWs* + gateway
// kingdom:data. Served-build Chrome proof: proof-blocked-runner.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path"; import vm from "node:vm";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client");
function loadAdapter() {
  const sent = [], warnings = [], sockets = [];
  class FakeWebSocket { // TEST double
    constructor(url) { this.url = url; this.readyState = 0; this.sentFrames = []; sockets.push(this); }
    send(m) { this.sentFrames.push(m); }
    close() { this.readyState = 3; if (this.onclose) this.onclose(); }
  }
  const sandbox = {
    window: {}, console: { warn: (m) => warnings.push(m) },
    WebSocket: FakeWebSocket,
    LibraryManager: { library: {} },
    mergeInto: (lib, obj) => Object.assign(lib, obj),
    UTF8ToString: (s) => s, // TEST: pointers are strings here
    SendMessage: (obj, fn, arg) => sent.push([obj, fn, arg]),
    lengthBytesUTF8: (s) => s.length, _malloc: () => 0, stringToUTF8: () => {},
  };
  sandbox.window = sandbox; // jslib uses window._concordWs
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(U, "Assets/Plugins/WebGL/ConcordWs.jslib"), "utf8"), sandbox);
  return { lib: sandbox.LibraryManager.library, sent, warnings, sockets, sandbox };
}
describe("MU-03 WebGL JS socket adapter", () => {
  it("open -> kingdom:data passthrough -> send -> close routing", () => {
    const { lib, sent, sockets } = loadAdapter();
    lib.ConcordWsConnect("wss://example.test/unity-ws");
    const ws = sockets[0];
    ws.readyState = 1; ws.onopen();
    const frame = JSON.stringify({ evt: "kingdom:data", data: { ok: true } });
    ws.onmessage({ data: frame });
    lib.ConcordWsSend(JSON.stringify({ evt: "kingdom:request", data: {} }));
    assert.deepEqual(sent, [["ConcordClient", "OnWsOpen", ""],
      ["ConcordClient", "OnWsMessage", frame]]);
    assert.equal(ws.sentFrames.length, 1);
    lib.ConcordWsClose();
    // deliberate close does not double-report as disconnect
    assert.equal(sent.filter(([, fn]) => fn === "OnWsClose").length, 0);
  });
  it("stale socket events cannot kill the new connection", () => {
    const { lib, sent, sockets } = loadAdapter();
    lib.ConcordWsConnect("wss://example.test/unity-ws");
    const old = sockets[0]; old.readyState = 1; old.onopen();
    lib.ConcordWsConnect("wss://example.test/unity-ws"); // replaces old
    const fresh = sockets[1]; fresh.readyState = 1; fresh.onopen();
    sent.length = 0;
    old.onclose(); old.onerror(); old.onmessage({ data: "{}" });
    assert.deepEqual(sent, []); // all stale-guarded
    fresh.onmessage({ data: '{"evt":"kingdom:data"}' });
    assert.equal(sent.length, 1);
  });
  it("binary frame + send-while-closed are named, not silent", () => {
    const { lib, sent, warnings, sockets } = loadAdapter();
    lib.ConcordWsConnect("wss://example.test/unity-ws");
    const ws = sockets[0]; ws.readyState = 1; ws.onopen();
    ws.onmessage({ data: new ArrayBuffer(4) });
    assert.equal(sent.filter(([, fn]) => fn === "OnWsMessage").length, 0);
    assert.ok(warnings.some((w) => w.includes("binary_frame_unsupported")));
    ws.readyState = 3;
    lib.ConcordWsSend("{}");
    assert.ok(warnings.some((w) => w.includes("send_dropped_not_open")));
    assert.equal(ws.sentFrames.length, 0);
  });
  it("contract: DllImports + OnWs* handlers + gateway kingdom:data", () => {
    const cs = fs.readFileSync(path.join(U, "Assets/Concordia/Scripts/ConcordClient.cs"), "utf8");
    for (const fn of ["ConcordWsConnect", "ConcordWsSend", "ConcordWsClose", "ConcordReadConfig"])
      assert.match(cs, new RegExp(`DllImport\\("__Internal"\\)\\] static extern \\w+ ${fn}\\(`), fn);
    for (const fn of ["OnWsOpen", "OnWsClose", "OnWsError", "OnWsMessage"])
      assert.match(cs, new RegExp(`public void ${fn}\\(`), fn);
    assert.match(cs, /evt == "kingdom:data"/);
    const gw = fs.readFileSync(path.join(ROOT, "server/lib/godot-gateway.js"), "utf8");
    assert.match(gw, /send\(client\.ws, "kingdom:data", kingdom\)/);
  });
});
