/**
 * The sports in the bar and their leagues, in bar order. No components here, so
 * the follow picker and tests can read it cheaply. Must match
 * server/lib/sports/registry.js; components/sports/app/__tests__/registry.test.ts
 * compares the two.
 */
export interface SportInfo {
  id: string; name: string;
  /** Other words people type for it. "Football" means two sports, so both answer to it. */
  aliases: string[];
  nav: 'day' | 'week';
  leagues: { id: string; name: string }[];
}

export const SPORT_INFO: SportInfo[] = [
  { id: 'football', name: 'Football', nav: 'week', aliases: ['american football', 'gridiron'], leagues: [
    { id: 'nfl', name: 'NFL' }, { id: 'ncaaf', name: 'College' }] },
  { id: 'basketball', name: 'Basketball', nav: 'day', aliases: ['hoops'], leagues: [
    { id: 'nba', name: 'NBA' }, { id: 'wnba', name: 'WNBA' }, { id: 'ncaab', name: 'College' }] },
  { id: 'baseball', name: 'Baseball', nav: 'day', aliases: [], leagues: [{ id: 'mlb', name: 'MLB' }] },
  { id: 'hockey', name: 'Hockey', nav: 'day', aliases: ['ice hockey'], leagues: [{ id: 'nhl', name: 'NHL' }] },
  { id: 'soccer', name: 'Soccer', nav: 'day', aliases: ['football', 'futbol', 'fútbol'], leagues: [
    { id: 'eng.1', name: 'Premier League' }, { id: 'uefa.champions', name: 'Champions League' },
    { id: 'esp.1', name: 'La Liga' }, { id: 'ger.1', name: 'Bundesliga' }, { id: 'ita.1', name: 'Serie A' },
    { id: 'fra.1', name: 'Ligue 1' }, { id: 'usa.1', name: 'MLS' }, { id: 'usa.nwsl', name: 'NWSL' }] },
];

export const leagueLabel = (sport: SportInfo, league: { name: string }) =>
  league.name === 'College' ? `College ${sport.name.toLowerCase()}` : league.name;

export const matchesSport = (s: SportInfo, q: string) =>
  [s.name, ...s.aliases, ...s.leagues.map((l) => leagueLabel(s, l))].some((w) => w.toLowerCase().includes(q));
