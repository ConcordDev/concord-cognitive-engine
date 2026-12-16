// #2711 follow-up: liveshare-edit's realtime push carries only the session code
// and op number. The `code:liveshare:<code>` room is joinable by any signed-in
// socket that has the code, so file content must stay behind liveshare-poll,
// which checks the caller is a participant.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import registerCodeActions from "../domains/code.js";

const actions = new Map();
registerCodeActions((d, n, fn) => actions.set(`${d}.${n}`, fn));
const call = (name, ctx, p) => actions.get(`code.${name}`)(ctx, null, p);
const prev = { state: globalThis._concordSTATE, rt: globalThis._concordREALTIME };
after(() => { globalThis._concordSTATE = prev.state; globalThis._concordREALTIME = prev.rt; });

test("the liveshare:op push names the session and op, never the file content", () => {
  globalThis._concordSTATE = { dtus: new Map() };
  const sent = [];
  globalThis._concordREALTIME = { io: { to: (room) => ({ emit: (event, payload) => sent.push({ room, event, payload }) }) } };
  const host = { userId: "host1", actor: { userId: "host1" } };
  const peer = { userId: "peer1", actor: { userId: "peer1" } };
  const p = call("projects-create", host, { name: "Ls" }).result.project;
  const code = call("liveshare-start", host, { projectId: p.id }).result.session.code;
  assert.equal(call("liveshare-join", peer, { code }).ok, true);
  assert.equal(call("liveshare-edit", peer, { code, path: "secret.js", content: "const KEY = 'do-not-broadcast';" }).ok, true);
  const op = sent.find((s) => s.event === "liveshare:op");
  assert.ok(op, "an op push is sent");
  assert.equal(op.room, `code:liveshare:${code}`);
  assert.deepEqual(Object.keys(op.payload).sort(), ["code", "seq"]);
  assert.equal(op.payload.code, code);
  assert.equal(Number.isInteger(op.payload.seq), true);
  assert.equal(JSON.stringify(sent).includes("do-not-broadcast"), false);
  const polled = call("liveshare-poll", host, { code, since: 0 });
  assert.equal(polled.result.ops.find((o) => o.kind === "edit").content, "const KEY = 'do-not-broadcast';", "participants still get it by poll");
});
