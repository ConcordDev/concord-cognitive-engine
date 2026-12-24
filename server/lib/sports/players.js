// server/lib/sports/players.js
//
// One player's page: who they are, this season, every season before it, and
// their last few games. Shaped from ESPN's public player pages. ESPN also sends
// projections, fantasy and betting blocks for some players; none are read here.

import { read } from "./espn-client.js";
import { num, shapePerson } from "./events.js";

const WEB = "https://site.api.espn.com/apis/common/v3/sports";
const MIN = 60_000;
const text = (v) => (v == null || v === "" ? null : String(v).trim() || null);
const photoOf = (h) => (/^https:\/\/a\.espncdn\.com\//.test(h || "") ? h : null);
/** ESPN writes birthdays day first ("31/8/1996"), whatever the reader's country. */
const bornOn = (v) => {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v || "");
  return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : null;
};
const zero = (v) => v == null || v === "" || v === "-" || v === "--" || Number(String(v).replace(/[,%:.+-]/g, "")) === 0;

/** A tennis player's or golfer's flag stands where a team's logo would. */
const soloParts = (a) => { const { country, flag } = shapePerson(a); return { country, flag }; };

/** ESPN's own names that a fan would misread. */
const RENAMED = { "Shootout Goals": ["SHO", "Shootout Goals"], "OBP Pct + SLG Pct": ["OPS", "On-base Plus Slugging"], "Starts-Substitute Appearances": ["APP", "Starts (and as a Sub)"] };
const named = (label, name) => { const [l, n] = RENAMED[name] || [String(label).trim(), name || String(label).trim()]; return { label: l, name: n }; };
/** ESPN writes the winner's score first; this puts the player's own team first, as on team pages. */
const ownFirst = (score, result) => {
  const m = /^(\d+)-(\d+)(.*)$/.exec(score || "");
  if (!m) return text(score);
  const [hi, lo] = [Number(m[1]), Number(m[2])].sort((a, b) => b - a);
  return `${result === "L" ? `${lo}–${hi}` : `${hi}–${lo}`}${m[3]}`;
};

export function readBio({ league }, id) {
  return read(`player:${league.id}:${id}`, `${WEB}/${league.path}/athletes/${id}`, 30 * MIN, (raw) => {
    const a = raw?.athlete;
    if (!a?.id) throw new Error("espn player: no athlete");
    const t = a.team;
    return {
      player: {
        ...soloParts(a), id: String(a.id), name: a.displayName || a.fullName, number: text(a.jersey), position: text(a.position?.abbreviation), positionName: text(a.position?.displayName),
        photo: photoOf(a.headshot?.href), height: text(a.displayHeight), weight: text(a.displayWeight), age: num(a.age), born: bornOn(a.displayDOB),
        from: text(a.displayBirthPlace) || text(a.citizenship), college: text(a.college?.name || a.collegeTeam?.displayName), draft: text(a.displayDraft),
        experience: text(a.displayExperience), hand: text(a.hand?.displayValue || a.displayBatsThrows), debut: num(a.debutYear),
        injury: a.injuries?.[0]?.status ? { status: a.injuries[0].status, since: a.injuries[0].date || null } : null,
        team: t?.id ? { id: String(t.id), name: t.displayName, abbrev: text(t.abbreviation) } : null,
      },
      season: a.statsSummary?.statistics?.length ? {
        name: text(a.statsSummary.displayName),
        stats: a.statsSummary.statistics.filter((s) => s.displayValue != null).map((s) => ({
          ...named(s.abbreviation || s.shortDisplayName || s.name, s.displayName), value: String(s.displayValue), rank: text(s.rankDisplayValue),
        })),
      } : null,
    };
  });
}

export const columnsOf = (c) => c.labels.map((label, i) => named(label, c.displayNames?.[i]));

/** Every season, one table per kind of number. ESPN has no such page for soccer. */
function readCareer({ sport, league }, id) {
  if (sport.id === "soccer") return Promise.resolve(null);
  return read(`career:${league.id}:${id}`, `${WEB}/${league.path}/athletes/${id}/stats`, 60 * MIN, (raw) => {
    if (!Array.isArray(raw?.categories)) throw new Error("espn career: no categories");
    return {
      career: raw.categories.filter((c) => Array.isArray(c.labels) && c.statistics?.length).map((c) => ({
        id: c.name, name: text(String(c.displayName || "").replace(/^(Regular Season|Season|Career) (?=\S)/, "")) || "Seasons", columns: columnsOf(c),
        rows: c.statistics.map((s) => ({
          season: text(s.season?.displayName) || String(s.season?.year ?? ""), team: text(raw.teams?.[s.teamSlug]?.abbreviation), cells: s.stats || [],
        })),
        total: c.totals?.length ? c.totals : null,
      // A quarterback's empty tackling table says nothing, so tables of zeros are left out.
      })).filter((c) => c.rows.some((r) => r.cells.some((v, i) => c.columns[i]?.label !== "GP" && !zero(v)))),
    };
  });
}

function readRecent({ sport, league }, id) {
  return read(`recent:${league.id}:${id}`, `${WEB}/${league.path}/athletes/${id}/overview`, 10 * MIN, (raw) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw) || raw.code) throw new Error("espn overview: no page");
    const log = raw.gameLog, lines = log?.statistics?.[0], stats = raw.statistics;
    return {
      recent: lines?.labels && log.events ? {
        name: text(log.displayName) || "Recent games", columns: columnsOf(lines),
        rows: (lines.events || []).flatMap((l) => {
          const e = log.events[l.eventId];
          const result = /^[WLDT]$/.test(e?.gameResult || "") ? (e.gameResult === "T" ? "D" : e.gameResult) : null;
          return e?.opponent ? [{
            id: String(e.id), start: e.gameDate, at: e.atVs === "@" ? "away" : "home", result, score: ownFirst(e.score, result), opponent: { id: text(e.opponent.id), name: e.opponent.displayName, abbrev: text(e.opponent.abbreviation), logo: text(e.opponent.logo) }, cells: l.stats || [],
          }] : [];
        }),
      } : null,
      // Soccer splits a season by competition; that's its nearest thing to a career table.
      competitions: sport.id === "soccer" && stats?.labels && stats.splits?.length ? {
        id: "competitions", name: "By competition", columns: columnsOf(stats), rows: stats.splits.map((s) => ({ season: text(s.displayName) || "", team: null, cells: s.stats || [] })), total: null,
      } : null,
      awards: (raw.awards || []).map((a) => ({ name: a.name, times: text(a.displayCount), seasons: a.seasons || [] })).filter((a) => a.name),
    };
  });
}

/** Throws only when ESPN won't say who the player is. */
export async function readPlayerPage(where, id) {
  if (where.sport.module.readPlayer) return where.sport.module.readPlayer(where, id);
  const bio = await readBio(where, id);
  const missing = [];
  const or = (name, p) => p.catch(() => { missing.push(name); return null; });
  const [career, recent] = await Promise.all([or("career", readCareer(where, id)), or("recent games", readRecent(where, id))]);
  return {
    player: bio.player, season: bio.season, fetchedAt: bio.fetchedAt, missing,
    career: career?.career || (recent?.competitions ? [recent.competitions] : []), recent: recent?.recent || null, awards: recent?.awards || [],
  };
}
