// server/domains/town-square.js
//
// Town Square actions (wild sweep F5), mounted as the first tab of
// the Society lens — no new app. One action serves the button and
// Kay; petition and vote are ask-first for an agent (lib/ask-first.js)
// because they publish words to a council and record a decision in
// the person's name. Reading needs a signed-in person, like the
// notebook. All checks live in lib/town-square.js, server-side.

import { actorId, guardAnonWrites } from "../lib/lens-authz.js";
import {
  townWeek, townCitizens, townCitizen, townCouncil, townMyPetitions,
  townPetitionDetail, townPetition, townVote,
} from "../lib/town-square.js";
import { currentSeasonId, currentYear } from "../emergent/concordia-cycles.js";

export default function registerTownSquareActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction);
  const town = (name, fn) => registerLensAction("town_square", name, async (ctx, _a, params) => {
    const me = actorId(ctx);
    if (!me) return { ok: false, error: "auth_required", message: "Sign in to open the town square." };
    if (!ctx?.db) return { ok: false, error: "no_database", message: "No database is available for the town square." };
    const r = await fn(ctx.db, me, params || {});
    return r.ok ? { ok: true, result: r } : { ...r, result: { errors: r.errors || (r.message ? [r.message] : []) } };
  });

  town("week", (db, me, p) => townWeek(db, {
    userId: me, limit: p.limit, offset: p.offset, decisionsOffset: p.decisionsOffset,
  }));
  town("citizens", (db, me, p) => townCitizens(db, { userId: me, limit: p.limit, offset: p.offset }));
  town("citizen", (db, me, p) => townCitizen(db, { userId: me, id: p.id || p.citizenId, limit: p.limit, offset: p.offset }));
  town("council", (db, me, p) => townCouncil(db, { userId: me, limit: p.limit, offset: p.offset }));
  town("my-petitions", (db, me, p) => townMyPetitions(db, { userId: me, limit: p.limit, offset: p.offset }));
  town("petition-detail", (db, me, p) => townPetitionDetail(db, { userId: me, id: p.id || p.petitionId }));
  town("petition", (db, me, p) => townPetition(db, {
    userId: me,
    realmId: p.realmId,
    topic: p.topic,
    body: p.body ?? null,
    idempotencyKey: p.idempotencyKey,
    seasonId: currentSeasonId(db),
    year: currentYear(db),
  }));
  town("vote", (db, me, p) => townVote(db, {
    userId: me, petitionId: p.petitionId || p.id, vote: p.vote, memberId: p.memberId,
  }));
}
