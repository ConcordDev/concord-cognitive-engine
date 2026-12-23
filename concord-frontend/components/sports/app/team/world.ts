/**
 * What each team's page looks and moves like.
 *
 * Colour comes from the team's own two colours. `scene` is the backdrop, drawn
 * from what the team is called or known for: a skyline for the Knicks, cloth in
 * the club's kit for a soccer side. `voice` is the lettering and `stage` is where
 * the crest stands. Named teams are listed; everyone else is read from the name,
 * and the team's id shifts the details so no two backdrops line up.
 */
import type { CSSProperties } from 'react';
import { contrast, css, fromHex, toRgb, type Lch } from './colour';

export type Scene = 'lights' | 'city' | 'ember' | 'water' | 'ice' | 'storm' | 'claw' | 'wing' | 'pinstripe' | 'stars' | 'forge' | 'ridge' | 'velvet' | 'speed' | 'cloth';
export type Voice = 'sign' | 'varsity' | 'heritage' | 'speed' | 'shoulders' | 'tech';
export type Stage = 'right' | 'center' | 'left';
export type Kit = 'plain' | 'stripes' | 'hoops' | 'halves' | 'sash';
type Rgb = [number, number, number];

export interface World {
  id: string; scene: Scene; voice: Voice; stage: Stage; kit: Kit; seed: number;
  /** For the backdrop: the team's first colour, its second, and the night behind them. */
  light: { a: Rgb; b: Rgb; night: Rgb };
  vars: CSSProperties;
  /** The team's home ground, when ESPN has a picture of it. */
  photo?: string | null;
  /** For the entrance. */
  crest?: { logo: string | null; abbrev: string | null; color: string | null };
}

const names = (scene: Scene, voice: Voice, list: string, stage?: Stage) => list.split(',').map((n) => [n.trim().toLowerCase(), { scene, voice, stage }] as const);
const TEAMS = new Map<string, { scene: Scene; voice: Voice; stage?: Stage }>([
  ...names('city', 'shoulders', 'Knicks', 'right'), ...names('city', 'tech', 'Nets,Liberty', 'left'), ...names('city', 'heritage', 'Mets,nhl:Rangers'), ...names('city', 'shoulders', 'nfl:Giants,Bulls,White Sox'),
  ...names('pinstripe', 'heritage', 'Yankees', 'center'), ...names('pinstripe', 'heritage', 'Cubs,Phillies,Twins,Red Sox,Dodgers,mlb:Giants', 'left'),
  ...names('ember', 'speed', 'Heat,Suns,Flames,Trail Blazers,Fire', 'right'), ...names('ember', 'sign', 'Chiefs,Hawks', 'right'),
  ...names('water', 'tech', 'Kraken,Marlins,Dolphins,Mariners', 'center'), ...names('water', 'shoulders', 'Sharks,Canucks,Islanders,Seahawks', 'right'),
  ...names('ice', 'sign', 'Avalanche,Blackhawks,Oilers', 'right'), ...names('ice', 'heritage', 'Canadiens,Maple Leafs,Red Wings', 'center'), ...names('ice', 'shoulders', 'Penguins,Sabres'),
  ...names('storm', 'tech', 'Thunder,Lightning,Storm', 'left'), ...names('storm', 'speed', 'Hurricanes'),
  ...names('claw', 'shoulders', 'Lions,Bengals,Bears,Bruins,Grizzlies', 'right'), ...names('claw', 'heritage', 'Tigers'), ...names('claw', 'speed', 'nfl:Panthers,nhl:Panthers,Jaguars,Raptors,Diamondbacks'), ...names('claw', 'sign', 'Timberwolves,Predators,Lynx'),
  ...names('wing', 'sign', 'Eagles,Falcons,Ravens,Ducks,Pelicans', 'center'), ...names('wing', 'heritage', 'mlb:Cardinals,Orioles,Blue Jays'), ...names('wing', 'speed', 'nfl:Cardinals'),
  ...names('stars', 'varsity', 'Cowboys,Patriots,mlb:Rangers,Nationals', 'left'), ...names('stars', 'speed', 'Mavericks,Astros,Stars,Capitals'), ...names('stars', 'tech', 'Magic,Wizards,Texans,Dream'), ...names('stars', 'heritage', '76ers'),
  ...names('forge', 'shoulders', 'Steelers,Pistons,Browns,Blue Jackets', 'right'), ...names('forge', 'sign', 'Guardians,Cavaliers,Pirates,Brewers'),
  ...names('ridge', 'shoulders', 'Nuggets,Rockies,Broncos,Wild', 'right'), ...names('ridge', 'varsity', 'Packers', 'left'), ...names('ridge', 'tech', 'Mammoth,Jazz'),
  ...names('velvet', 'heritage', 'Lakers,Celtics,nba:Kings,Royals,Saints,Braves', 'center'), ...names('velvet', 'tech', 'Golden Knights,nhl:Kings,Aces,Sparks'), ...names('velvet', 'sign', 'Vikings,49ers,Commanders'),
  ...names('speed', 'speed', 'Rockets,nfl:Jets,nhl:Jets,Chargers,Colts,Flyers,Pacers,Mercury,Comets,Clippers,Spurs,Bills'),
]);
// Read from the name, for the hundreds of college sides and anyone new.
const BY_WORD: [RegExp, Scene][] = [
  [/tiger|lion|panther|jaguar|bear|bruin|wildcat|cougar|bobcat|wol(f|ves)|husk|bulldog|grizzl|badger|gator|leopard|lynx|raptor|cub|terrier|dog/i, 'claw'],
  [/eagle|hawk|falcon|cardinal|owl|raven|bird|jay|duck|gull/i, 'wing'],
  [/fire|flame|sun|heat|blaze|dragon|devil|phoenix|dynamo/i, 'ember'],
  [/wave|tide|shark|dolphin|marlin|anchor|mariner|sail|pirate|buccaneer|current|crab|seminole/i, 'water'],
  [/storm|thunder|lightning|cyclone|hurricane|earthquake/i, 'storm'],
  [/ice|frost|avalanche|penguin|blizzard|bison|seawol/i, 'ice'],
  [/mountain|volunteer|rapid|timber|ram|hoosier|buffalo|cowboy|aggie/i, 'ridge'],
  [/steel|iron|boiler|forge|engineer|miner|hammer|knight|spartan|trojan|titan/i, 'forge'],
  [/king|queen|royal|monarch|crown|duke|blue devil|saint|prince|dons?$|lord/i, 'velvet'],
  [/star|patriot|colonial|minutem|general|ranger|galaxy|magic|spirit|comet/i, 'stars'],
  [/mustang|bronco|racer|colt|charger|rocket|jet|flyer|stampede|express|horse/i, 'speed'],
];
// Kits known by their pattern. Everyone else wears a plain shirt rather than a guessed one.
const KITS: [Kit, string][] = [
  ['stripes', 'Newcastle United,Sunderland,Brighton & Hove Albion,Brentford,Crystal Palace,AFC Bournemouth,Barcelona,Atlético Madrid,Athletic Club,Espanyol,Real Sociedad,Real Betis,Alavés,Levante,Deportivo,Málaga,Internazionale,AC Milan,Juventus,Atalanta,Udinese,Bologna,Lecce'],
  ['hoops', 'Sporting CP'], ['halves', 'Feyenoord Rotterdam,Genoa,Cagliari'], ['sash', 'Rayo Vallecano,AS Monaco'],
];
const HERITAGE = 'Arsenal,Liverpool,Everton,Chelsea,Real Madrid,Barcelona,Juventus,AC Milan,AS Roma,Fulham,Aston Villa,Lazio,Fiorentina,Newcastle United,Tottenham Hotspur,Bayern Munich'.split(',');

export const LETTERS = [244, 246, 241] as Rgb;
const paint = (c: Lch, over: Partial<Lch>) => toRgb({ ...c, ...over });
/** Lifts a colour until it reads as text on `on`. */
function legible(c: Lch, on: Rgb, need: number): Rgb {
  for (let l = Math.max(c.l, 0.6); l < 1; l += 0.01) { const rgb = toRgb({ ...c, l }); if (contrast(rgb, on) >= need) return rgb; }
  return LETTERS;
}
const grey = (c: Lch) => c.c < 0.035;
const far = (a: Lch, b: Lch) => Math.abs(a.l - b.l) + 2.2 * Math.hypot(a.c * Math.cos(a.h) - b.c * Math.cos(b.h), a.c * Math.sin(a.h) - b.c * Math.sin(b.h));

export interface TeamIdentity { id: string; sport: string; league: string; name: string; nick: string; color: string | null; alt: string | null }

export function worldFor(t: TeamIdentity): World {
  const seed = [...`${t.league}:${t.id}`].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7);
  const one = fromHex(t.color || '3a4a55'), two = fromHex(t.alt || 'ffffff');
  // The night takes its hue from whichever colour has one; a black-and-gold side gets a true black.
  const field = grey(one) && one.l > 0.6 && !grey(two) ? two : one;
  const tint = grey(field) ? field.c * 0.3 : Math.min(0.05, Math.max(0.03, field.c * 0.32));
  const night = paint(field, { l: 0.135, c: tint * 0.8 }), raised = paint(field, { l: 0.205, c: tint });
  // The second light is the other colour if it shines; otherwise a brighter cut of the first.
  const pair = [one, two].sort((a, b) => Number(grey(a)) - Number(grey(b)) || b.l - a.l);
  const bright = !grey(two) && two.l > 0.42 && far(one, two) > 0.18 ? two : grey(one) || one.l < 0.3 ? pair[0] : one;
  const accent = legible(bright, raised, 5);
  const wall = paint(field, { l: Math.min(0.44, Math.max(0.3, field.l)), c: field.c });
  const known = TEAMS.get(`${t.league}:${t.nick}`.toLowerCase()) || TEAMS.get(t.nick.toLowerCase());
  const kit = KITS.find(([, list]) => list.split(',').includes(t.name))?.[0] || 'plain';
  const college = t.league === 'ncaab' || t.league === 'ncaaf';
  const club = t.sport === 'soccer';
  const scene = club ? 'cloth' : known?.scene || BY_WORD.find(([re]) => re.test(t.nick))?.[1] || 'lights';
  const voice = club ? (HERITAGE.includes(t.name) ? 'heritage' : (['sign', 'shoulders', 'tech'] as const)[seed % 3]) : known?.voice || (college ? 'varsity' : 'sign');
  const stage = known?.stage || (['right', 'left', 'center'] as const)[seed % 3];
  return {
    id: `${t.league}-${t.id}`, scene, voice, stage, kit, seed: (seed % 997) / 997,
    light: { a: paint(one, { l: Math.min(0.78, Math.max(0.42, one.l)) }), b: accent, night },
    vars: {
      '--lk-surface': css(night), '--lk-surface-raised': css(raised), '--lk-line': css(paint(field, { l: 0.33, c: tint * 1.2 })),
      '--lk-accent': css(accent), '--lk-on-accent': css(paint(bright, { l: 0.16, c: 0.03 })), '--lk-text-muted': css(paint(field, { l: 0.77, c: Math.min(0.03, field.c * 0.2) })),
      '--sb-recess': css(paint(field, { l: 0.165, c: tint * 0.9 })), '--sb-tile': css(paint(field, { l: 0.27, c: tint * 1.3 })),
      '--w-wall': css(wall), '--w-tint': css(paint(field, { l: grey(field) ? 0.62 : Math.min(0.66, Math.max(0.5, field.l + 0.06)), c: grey(field) ? field.c : Math.max(field.c, 0.1) })), '--w-first': css(paint(one, { l: Math.min(0.7, Math.max(0.36, one.l)) })), '--w-second': css(accent),
    } as CSSProperties,
  };
}
