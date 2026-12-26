
// MU-M10 two-client test, automated (REQ-4). Two TEST clients
// drive a LOCAL in-process gateway harness composed of the real
// B15 modules + concordia-session: join, AOI-visible move,
// chat (block enforcement), party invite/accept, remote-combat
// presentation + ack-not-applied, resume dedupe. This is real
// server-side two-client proof. The Unity-client leg (two real
// clients rendering) is proof-blocked-runner, labelled, NOT
// claimed. No prod/external contact. Behind cf.net.twoClientTest.
import { joinSession, snapshotSession, resetSessionsForTest }
  from "./concordia-session.js";
import { derivePresence } from "./concordia-presence-visibility.js";
import { createChatPanel } from "./concordia-chat-panel.js";
import { createPartyStore } from "./concordia-party-invite.js";
import { createRemoteCombatPresenter } from "./concordia-remote-combat.js";
import { createSocialSafetyStore } from "./concordia-social-safety.js";
export const TWO_CLIENT_LABELS = Object.freeze({
  scope: "local in-process TEST harness; two TEST clients; never prod/external",
  unityClientLeg: "proof-blocked-runner (two Unity clients rendering not run)",
});
export function runTwoClientScenario() {
  resetSessionsForTest();
  const steps = [];
  const check = (name, cond) => steps.push({ name, pass: !!cond });
  const safety = createSocialSafetyStore();
  const chat = createChatPanel({ safety });
  const parties = createPartyStore({ safety });
  const combat = createRemoteCombatPresenter();
  // join (both TEST clients, same world)
  joinSession("test-world", "test-client:a", { x: 0, z: 0 });
  joinSession("test-world", "test-client:b", { x: 5, z: 5 });
  check("join-both", snapshotSession("test-world").count === 2);
  // move + AOI presence: b visible to a; far peer hidden with AOI on
  const presence = derivePresence({ viewerId: "test-client:a",
    viewerPos: { x: 0, z: 0 }, aoiEnabled: true, nowMs: 100, rows: [
      { userId: "test-client:b", x: 5, z: 5, atMs: 100 },
      { userId: "test-client:far", x: 9000, z: 9000, atMs: 100 }] });
  check("aoi-presence", presence.length === 1
    && presence[0].userId === "test-client:b");
  // chat both ways + block enforcement
  chat.send({ senderId: "test-client:a", channel: "world",
    text: "hello from A (TEST)", nowMs: 1 });
  chat.send({ senderId: "test-client:b", channel: "world",
    text: "hello from B (TEST)", nowMs: 2 });
  check("chat-both", chat.view({ viewerId: "test-client:a" }).length === 2);
  safety.block({ userId: "test-client:a", targetId: "test-client:b" });
  check("chat-block-enforced",
    chat.view({ viewerId: "test-client:a" }).length === 1);
  safety.unblock({ userId: "test-client:a", targetId: "test-client:b" });
  // party invite/accept
  const inv = parties.invite({ fromId: "test-client:a",
    toId: "test-client:b", nowMs: 10 }).invite;
  const acc = parties.respond({ inviteId: inv.id,
    userId: "test-client:b", accept: true, nowMs: 11 });
  check("party-accept", acc.ok && acc.party.members.length === 2);
  // combat presentation + ack not applied + dedupe on replay
  const ev = { eventId: "test-ev:1", actorId: "test-client:a",
    targetId: "test-client:b", kind: "hit", damage: 10,
    targetHpAfter: 90 };
  check("combat-present", combat.present(ev).presentation.targetHpAfter === 90);
  check("combat-replay-deduped", combat.present(ev).deduped === true);
  check("combat-ack-not-applied",
    combat.ack({ eventId: ev.eventId, userId: "test-client:b" }).applied === false);
  // resume: b rejoins, still one member, presence deduped
  joinSession("test-world", "test-client:b", { x: 6, z: 6 });
  check("resume-no-duplicate", snapshotSession("test-world").count === 2);
  resetSessionsForTest();
  return { ok: steps.every((s) => s.pass), steps,
    labels: TWO_CLIENT_LABELS };
}
