/**
 * What each app is for, in one plain sentence: the line under its name when a
 * link to it is shared, and in search results. Every line says only what the
 * app does today, so change it with the app. tests/app-lines.test.ts holds the
 * list to the shelf.
 */

import { parentApp, type ShelfApp } from './shelf';
import { getLensById } from '@/lib/lens-registry';

export const APP_LINES: Readonly<Record<string, string>> = {
  healthcare: 'A clinic’s desk: patients, visits, notes and medicines in one place.',
  'mental-health': 'Check in with how you feel, breathe, meditate and see what helps.',
  legal: 'Run a law practice: cases, deadlines, time, contracts and research.',
  hr: 'People, time off, shifts and hiring, for a team of any size.',
  'creative-writing': 'Write stories, novels and poems, and keep every draft.',
  trades: 'Quote the job, book it, do it and bill it, from your phone.',
  projects: 'Plan the work, split it into tasks and see what’s holding it up.',
  manufacturing: 'Make it, stock it, buy for it and ship it, all from one floor.',
  research: 'Find papers, take notes, check sources and cite them as you write.',
  lab: 'Plan experiments, record each step and make sense of the results.',
  calendar: 'Your days, and everything Concord knows is coming up in them.',
  message: 'Talk with people you know, and read your email beside it.',
  social: 'Post, follow, ask and answer, with no ads in between.',
  household: 'Chores, repairs, kids, pets and projects: the running of a home.',
  food: 'What’s for tonight: recipes, a plan for the week and the shopping list.',
  environment: 'See what the planet is doing right now, and keep a field log of your own.',
  carbon: 'Measure a footprint year by year, and see where it comes from.',
  mining: 'Drill holes, pit plans, blasts and safety for a working mine.',
  astronomy: 'Tonight’s sky from where you stand, the space station and the next launches.',
  engineering: 'Show your working: beams, frames, bolts and tolerances, with units checked.',
  linguistics: 'Learn a language with cards that come back when you’re about to forget.',
  council: 'Propose, discuss and vote on how things are run.',
  analytics: 'See how your work is doing, and find what your data is missing.',
  restaurant: 'Menus, orders, tables and stock for a kitchen.',
  productivity: 'Type a task the way you’d say it, and see what today holds.',
  docs: 'Write together, with a history you can go back through.',
  daily: 'A few lines a day, and a way to look back on them.',
  fitness: 'Log every set even with no signal, bring in your runs, and train to a plan.',
  travel: 'Paste your booking emails and get the whole trip, day by day.',
  atlas: 'Save places, plan routes and look up what’s around them.',
  whiteboard: 'An endless board to sketch, map and think on.',
  sports: 'Scores, standings, your teams and your own games.',
  fashion: 'Your wardrobe on screen: put outfits together and see what you wear.',
  agents: 'Set up AI helpers, give them work and see everything they did.',
  'game-design': 'Design a game: its rules, levels, story and world.',
  cognition: 'Keep the questions you want answered, and watch what turns up.',
  chat: 'Think out loud with an AI that can use every app here.',
  photos: 'Develop your photos: light, colour, retouching and presets.',
  code: 'Write, run and review code in your browser.',
  education: 'Take a course, teach one, or study with cards and quizzes.',
  graph: 'See how everything you’ve saved connects.',
  'film-studios': 'Take a film from script and schedule to its first screening.',
  art: 'Paint in layers with real brushes, right in your browser.',
  events: 'Design the invitation, take replies and run the door for anything you put on.',
  voice: 'Record it, read it back and pull out what mattered.',
  creator: 'Everything you make, who it reaches and what it earns.',
  marketing: 'Plan a campaign, write every piece and get it approved.',
  automotive: 'Every car you own: fuel, service, costs and recalls.',
  'app-maker': 'Build an app of your own from ready-made parts.',
  database: 'Open a database, look through it and ask it questions.',
  security: 'Follow alerts, work cases and check for known weaknesses.',
  government: 'Follow bills, spending and records, and run a public office.',
  nonprofit: 'Donors, gifts, grants, volunteers and campaigns for a good cause.',
  agriculture: 'Fields, crops, animals and machines, season by season.',
  aviation: 'Flights, aircraft, weather, and weight and balance.',
  'law-enforcement': 'Cases, evidence, reports and dispatch for public safety.',
  defense: 'A planning desk for missions, equipment, people and supply.',
  eco: 'The air where you are, the life around you and your own footprint.',
  sim: 'Set up a simulation, run it and see what changes.',
  experience: 'Run user research, and build a portfolio of your work.',
  history: 'Build timelines, look up the past and cite where it came from.',
  ar: 'Build a scene in 3D, then stand it in the room in front of you.',
  observe: 'Write up what’s been happening in Concordia, with the evidence.',
  board: 'Pin up tasks and goals, and move them along.',
  music: 'Listen, make playlists and learn what’s behind each track.',
  news: 'Headlines from many sources, side by side.',
  podcast: 'Listen to shows, or make your own and edit it by the words.',
  retail: 'Run a shop: stock, sales, customers and orders.',
  studio: 'Record, mix and master music in your browser.',
  animation: 'Draw frame by frame and watch it move.',
  dtus: 'Everything you’ve saved, in one place to browse and search.',
  conkay: 'Say what you want built. It’s modelled in 3D and tested before you make it.',
  world: 'A 3D world to live in, with quests, trades and other people.',
  finance: 'See what comes in, what goes out and what’s left.',
  accounting: 'Keep the books: invoices, bills, expenses and reports.',
  insurance: 'Every policy you hold, what it covers and when it renews.',
  realestate: 'Keep the homes you’re looking at, compare them and plan each viewing.',
  market: 'Timed auctions for things people have made.',
  marketplace: 'A place to show what you make and find what others have made.',
  crypto: 'A record of the coins you hold and what you paid. It only watches, never trades.',
  bounties: 'Post work that needs doing, or find some worth taking on.',
  vault: 'A small, curated hall of work meant to last.',
  telecommunications: 'Plan sites, coverage and spectrum, and track outages.',
};

/** Apps photographed in use (scripts/capture-app-screens.mjs, public/app-screens). */
export const APP_PHOTOS: ReadonlySet<string> = new Set([
  'accounting', 'board', 'bounties', 'calendar', 'carbon', 'chat', 'conkay', 'engineering',
  'environment', 'events', 'finance', 'fitness', 'food', 'hr', 'insurance', 'lab', 'marketing', 'projects',
  'realestate', 'research', 'restaurant', 'retail', 'studio', 'trades',
  'travel',
]);

export const SITE_LINE = 'Apps for work, home, study, art and play, all in one place. Free, no ads, no subscriptions.';

/** The app a page address belongs to; undefined for account, operator and other pages. */
export function appAt(pathname: string | null): ShelfApp | undefined {
  const lens = /^\/lenses\/([a-z0-9-]+)/.exec(pathname ?? '')?.[1];
  return lens ? parentApp(lens) : undefined;
}
/**
 * The name the page's own header shows: the lens itself (Carpentry), not the
 * shelf app it belongs to (Trades). The browser tab uses this, so tab and
 * header name the same thing; the link preview still shares the shelf app.
 */
export function pageNameAt(pathname: string | null): string | undefined {
  const lens = /^\/lenses\/([a-z0-9-]+)/.exec(pathname ?? '')?.[1];
  if (!lens) return undefined;
  return getLensById(lens)?.name ?? parentApp(lens)?.name;
}
/** Where an app's link preview picture is drawn (app/card/[app]/route.tsx). */
export const cardFor = (app: ShelfApp) => `/card/${app.id}.jpg`;
/** Concord's own link preview picture, for every page that isn't an app (same route). */
export const SITE_CARD = '/card/concord.jpg';
