/** Which numbers matter in each sport, and who leads the team in them. */
import type { Player } from './types';

interface Lead { group: string; stat: string; name: string; low?: boolean; qualified?: boolean; most?: string }
export const LEADS: Record<string, Lead[]> = {
  basketball: [{ group: 'game', stat: 'avgPoints', name: 'Points a game' }, { group: 'game', stat: 'avgRebounds', name: 'Rebounds a game' }, { group: 'game', stat: 'avgAssists', name: 'Assists a game' }, { group: 'game', stat: 'avgBlocks', name: 'Blocks a game' }],
  football: [{ group: 'passing', stat: 'passingYards', name: 'Passing yards' }, { group: 'rushing', stat: 'rushingYards', name: 'Rushing yards' }, { group: 'receiving', stat: 'receivingYards', name: 'Receiving yards' }, { group: 'defensive', stat: 'totalTackles', name: 'Tackles' }],
  baseball: [{ group: 'batting', stat: 'homeRuns', name: 'Home runs' }, { group: 'batting', stat: 'avg', name: 'Batting average', qualified: true }, { group: 'pitching', stat: 'ERA', name: 'Earned run average', low: true, qualified: true }, { group: 'pitching', stat: 'strikeouts', name: 'Strikeouts' }],
  hockey: [{ group: 'team', stat: 'points', name: 'Points' }, { group: 'team', stat: 'goals', name: 'Goals' }, { group: 'team', stat: 'assists', name: 'Assists' }, { group: 'goalkeeping', stat: 'savePct', name: 'Save percentage', most: 'games' }],
  soccer: [{ group: 'season', stat: 'totalGoals', name: 'Goals' }, { group: 'season', stat: 'goalAssists', name: 'Assists' }, { group: 'season', stat: 'shotsOnTarget', name: 'Shots on target' }, { group: 'season', stat: 'saves', name: 'Saves' }],
};
/** Columns of the stats page, by group, in the order a fan reads them. */
export const COLUMNS: Record<string, { group: string; name: string; stats: string[]; needs?: string }[]> = {
  basketball: [{ group: 'game', name: 'Season averages', needs: 'gamesPlayed', stats: ['gamesPlayed', 'avgMinutes', 'avgPoints', 'avgRebounds', 'avgAssists', 'avgSteals', 'avgBlocks', 'avgTurnovers', 'fieldGoalPct', 'threePointPct', 'freeThrowPct'] }],
  football: [
    { group: 'passing', name: 'Passing', stats: ['completions', 'passingAttempts', 'completionPct', 'passingYards', 'yardsPerPassAttempt', 'passingTouchdowns', 'interceptions', 'sacks', 'QBRating'] },
    { group: 'rushing', name: 'Rushing', needs: 'rushingAttempts', stats: ['rushingAttempts', 'rushingYards', 'yardsPerRushAttempt', 'longRushing', 'rushingTouchdowns', 'rushingYardsPerGame'] },
    { group: 'receiving', name: 'Receiving', needs: 'receptions', stats: ['receptions', 'receivingTargets', 'receivingYards', 'yardsPerReception', 'longReception', 'receivingTouchdowns'] },
    { group: 'defensive', name: 'Defense', needs: 'totalTackles', stats: ['totalTackles', 'soloTackles', 'assistTackles', 'sacks', 'tacklesForLoss', 'passesDefended', 'interceptions'] },
    { group: 'kicking', name: 'Kicking', stats: ['fieldGoalsMade', 'fieldGoalAttempts', 'fieldGoalPct', 'longFieldGoalMade', 'extraPointsMade', 'totalKickingPoints'] }],
  baseball: [
    { group: 'batting', name: 'Batting', needs: 'atBats', stats: ['gamesPlayed', 'atBats', 'runs', 'hits', 'homeRuns', 'RBIs', 'stolenBases', 'avg', 'onBasePct', 'slugAvg', 'OPS'] },
    { group: 'pitching', name: 'Pitching', needs: 'innings', stats: ['gamesPlayed', 'gamesStarted', 'wins', 'losses', 'saves', 'innings', 'strikeouts', 'walks', 'ERA', 'WHIP'] }],
  hockey: [
    { group: 'team', name: 'Skaters', needs: 'games', stats: ['games', 'goals', 'assists', 'points', 'plusMinus', 'penaltyMinutes', 'powerPlayGoals', 'shotsTotal', 'shootingPct', 'timeOnIcePerGame'] },
    { group: 'goalkeeping', name: 'Goalies', stats: ['games', 'wins', 'losses', 'overtimeLosses', 'avgGoalsAgainst', 'savePct', 'saves', 'shotsAgainst'] }],
  soccer: [{ group: 'season', name: 'This season', needs: 'appearances', stats: ['appearances', 'subIns', 'totalGoals', 'goalAssists', 'totalShots', 'shotsOnTarget', 'foulsCommitted', 'yellowCards', 'redCards', 'saves'] }],
};
export const figure = (v: string | undefined | null) => { const n = Number(String(v ?? '').replace(/[,%+]/g, '')); return v == null || v === '' || !Number.isFinite(n) ? null : n; };
const of = (p: Player, group: string, stat: string) => p.stats[group]?.[stat]?.value;

export interface Leader { name: string; value: string; player: Player }
export function leaders(sport: string, players: Player[]): Leader[] {
  return (LEADS[sport] || []).flatMap((l) => {
    let pool = players.map((player) => ({ player, value: of(player, l.group, l.stat), n: figure(of(player, l.group, l.stat)) })).filter((r): r is { player: Player; value: string; n: number } => r.n != null && r.value != null);
    if (l.qualified) pool = pool.filter((r) => of(r.player, l.group, 'isQualified') === '1');
    if (l.most) pool.sort((a, b) => (figure(of(b.player, l.group, l.most!)) || 0) - (figure(of(a.player, l.group, l.most!)) || 0));
    else pool.sort((a, b) => (l.low ? a.n - b.n : b.n - a.n));
    const top = pool[0];
    return top && top.n !== 0 ? [{ name: l.name, value: top.value, player: top.player }] : [];
  });
}
/** The one or two numbers to show on a player's card. */
export function headline(sport: string, p: Player): { label: string; value: string }[] {
  const g = (COLUMNS[sport] || []).find((c) => p.stats[c.group] && (!c.needs || figure(of(p, c.group, c.needs))));
  if (!g) return [];
  const pick: Record<string, string[]> = { game: ['avgPoints', 'avgRebounds', 'avgAssists'], passing: ['passingYards', 'passingTouchdowns', 'QBRating'], rushing: ['rushingYards', 'rushingTouchdowns', 'yardsPerRushAttempt'], receiving: ['receivingYards', 'receptions', 'receivingTouchdowns'], defensive: ['totalTackles', 'sacks', 'interceptions'], kicking: ['fieldGoalPct', 'fieldGoalsMade', 'totalKickingPoints'], batting: ['avg', 'homeRuns', 'RBIs'], pitching: ['ERA', 'strikeouts', 'innings'], team: ['goals', 'assists', 'points'], goalkeeping: ['savePct', 'avgGoalsAgainst', 'wins'], season: ['appearances', 'totalGoals', 'goalAssists'] };
  return (pick[g.group] || []).flatMap((s) => (p.stats[g.group][s] ? [p.stats[g.group][s]] : []));
}
