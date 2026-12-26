
// MU-M06 party invite. State machine over an in-memory TEST
// store (labelled; persistence adapter is caller's DB):
// pending -> accepted | declined | expired | cancelled.
// Expiry evaluated on injected clock at read/act time. A party
// exists only after accept; invite alone grants nothing.
// Party size cap is tuning-pending. Blocked invitees: caller
// passes safety store; blocked inviter cannot invite (MA-08).
// Behind cf.social.partyInvite (default OFF).
export const PARTY_TUNING = Object.freeze({ maxPartySize: 5,
  inviteTtlMs: 60_000, tuningPending: true });
export function createPartyStore({ tuning = PARTY_TUNING,
    safety = null } = {}) {
  const invites = new Map(); const parties = new Map(); let seq = 0;
  const expire = (inv, nowMs) => {
    if (inv.status === "pending" && nowMs - inv.createdAtMs > tuning.inviteTtlMs)
      {inv.status = "expired";}
    return inv;
  };
  return {
    invite({ fromId, toId, nowMs = 0 } = {}) {
      if (!fromId || !toId) return { ok: false, reason: "missing-ids" };
      if (fromId === toId) return { ok: false, reason: "self-invite" };
      if (safety && safety.blockedFor(toId).includes(fromId))
        {return { ok: false, reason: "blocked-by-invitee" };}
      for (const inv of invites.values()) {
        expire(inv, nowMs);
        if (inv.fromId === fromId && inv.toId === toId
            && inv.status === "pending")
          {return { ok: false, reason: "duplicate-pending", inviteId: inv.id };}
      }
      const inv = { id: `invite:${++seq}`, fromId, toId,
        status: "pending", createdAtMs: nowMs };
      invites.set(inv.id, inv);
      return { ok: true, invite: { ...inv } };
    },
    respond({ inviteId, userId, accept, nowMs = 0 } = {}) {
      const inv = invites.get(inviteId);
      if (!inv) return { ok: false, reason: "unknown-invite" };
      expire(inv, nowMs);
      if (inv.status !== "pending")
        {return { ok: false, reason: `invite-${inv.status}` };}
      if (userId !== inv.toId) return { ok: false, reason: "not-invitee" };
      if (!accept) { inv.status = "declined";
        return { ok: true, invite: { ...inv }, party: null }; }
      let party = [...parties.values()]
        .find((p) => p.members.includes(inv.fromId));
      if (!party) { party = { id: `party:${parties.size + 1}`,
        leaderId: inv.fromId, members: [inv.fromId] };
        parties.set(party.id, party); }
      if (!party.members.includes(inv.toId)) {
        if (party.members.length >= tuning.maxPartySize)
          {return { ok: false, reason: "party-full",
            maxPartySize: tuning.maxPartySize };}
        party.members.push(inv.toId);
      }
      inv.status = "accepted";
      return { ok: true, invite: { ...inv },
        party: { ...party, members: party.members.slice() } };
    },
    cancel({ inviteId, userId } = {}) {
      const inv = invites.get(inviteId);
      if (!inv || inv.status !== "pending")
        {return { ok: false, reason: "not-pending" };}
      if (userId !== inv.fromId) return { ok: false, reason: "not-inviter" };
      inv.status = "cancelled";
      return { ok: true, invite: { ...inv } };
    },
    partyOf: (userId) => {
      const p = [...parties.values()].find((x) => x.members.includes(userId));
      return p ? { ...p, members: p.members.slice() } : null;
    },
    storeKind: "in-memory TEST store; persistence is caller DB",
  };
}
