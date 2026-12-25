import '@testing-library/jest-dom/vitest';
import { configure } from '@testing-library/react';
import { vi, beforeEach } from 'vitest';

// The full `vitest run --coverage` is heavy (v8 instrumentation, jsdom
// environment ~165s); under that load the default 1000ms waitFor timeout flakes
// on components that do an async fetch before first paint (e.g. WalletPage's
// balance card / Buy-CC button). 5s gives ample headroom without masking real
// failures (a genuinely-broken assertion still fails, just later).
configure({ asyncUtilTimeout: 5000 });

// next/font/google is resolved by the Next.js compiler at build time; under
// vitest (jsdom or node) the real module cannot load, so any component that
// declares a font at module scope (e.g. components/splash/fonts.ts) threw on
// import. Each loader returns what Next returns at runtime: a className, a
// style with the family, and the CSS variable when one is asked for. The
// faces are listed explicitly (every face the app declares today): a new face
// fails loudly here instead of being silently stubbed.
vi.mock('next/font/google', () => {
  const face = (family: string) => (opts: { variable?: string } = {}) => ({
    className: `font-${family.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    style: { fontFamily: `'${family}'` },
    ...(opts.variable ? { variable: opts.variable } : {}),
  });
  return {
    DM_Sans: face('DM Sans'),
    // Travel — the Steamer Trunk (components/travel/trunk/fonts.ts)
    Abril_Fatface: face('Abril Fatface'),
    Alegreya_Sans: face('Alegreya Sans'),
    // Finance — the Envelope Desk (components/finance/desk/deskFonts.ts)
    Besley: face('Besley'),
    Syne_Mono: face('Syne Mono'),
    Limelight: face('Limelight'),
    Hind: face('Hind'),
    Fredoka: face('Fredoka'),
    Libre_Franklin: face('Libre Franklin'),
    // Marketplace — the Market Hall (components/marketplace/hall/hallFonts.ts)
    Karla: face('Karla'),
    Patrick_Hand: face('Patrick Hand'),
    Yeseva_One: face('Yeseva One'),
    JetBrains_Mono: face('JetBrains Mono'),
    Source_Serif_4: face('Source Serif 4'),
    Instrument_Serif: face('Instrument Serif'),
    Montserrat: face('Montserrat'),
    // Lab, The Bench (components/lab/benchFonts.ts)
    Inter: face('Inter'),
    // Restaurant — The Pass (components/restaurant/pass/fonts.ts)
    Antonio: face('Antonio'),
    Host_Grotesk: face('Host Grotesk'),
    // Real Estate — the Agent's Window (components/realestate/window/fonts.ts)
    Petrona: face('Petrona'),
    // Death Insurance — the Sealed Envelope (components/death-insurance/envelope/fonts.ts)
    Bellefair: face('Bellefair'),
    Lato: face('Lato'),
    // Crypto — the Coin Cabinet (components/crypto/cabinet/fonts.ts)
    // Bounties: the Commission Board (components/bounties/board/fonts.ts)
    Rokkitt: face('Rokkitt'),
    Cabin: face('Cabin'),
    Marcellus: face('Marcellus'),
    Wix_Madefor_Text: face('Wix Madefor Text'),
    // Marketing — the Campaign Board (components/marketing/board/fonts.ts)
    Domine: face('Domine'),
    // Accounting — the Day Book (components/accounting/book/fonts.ts)
    Commissioner: face('Commissioner'),
    Inconsolata: face('Inconsolata'),
    Zilla_Slab: face('Zilla Slab'),
    // Film Studios — the Production Office (components/film-studios/office/officeFonts.ts)
    Oswald: face('Oswald'),
    Manrope: face('Manrope'),
    Cutive_Mono: face('Cutive Mono'),
    // Insurance — the Policy Folder
    Cousine: face('Cousine'),
    Reddit_Sans: face('Reddit Sans'),
    // Animation — the Light Table (components/animation/table/tableFonts.ts)
    Josefin_Sans: face('Josefin Sans'),
    Figtree: face('Figtree'),
    Shadows_Into_Light: face('Shadows Into Light'),
    Red_Hat_Mono: face('Red Hat Mono'),
    // Calendar — the Almanac (components/calendar/almanacFonts.ts)
    Literata: face('Literata'),
    // Education — the Reading Room (components/education/reading/readingFonts.ts)
    Libre_Baskerville: face('Libre Baskerville'),
    Special_Elite: face('Special Elite'),
    // Carbon — the Ice Core (components/carbon/ice/iceFonts.ts)
    Encode_Sans_Semi_Expanded: face('Encode Sans Semi Expanded'),
    Radio_Canada: face('Radio Canada'),
    Nanum_Gothic_Coding: face('Nanum Gothic Coding'),
    Public_Sans: face('Public Sans'),
    // Food — the Counter (components/food/counter/counterFonts.ts)
    Shrikhand: face('Shrikhand'),
    Plus_Jakarta_Sans: face('Plus Jakarta Sans'),
    Martian_Mono: face('Martian Mono'),
    // Home — the Fridge Door (components/household/door/doorFonts.ts)
    Gabarito: face('Gabarito'),
    Lexend: face('Lexend'),
    // Social — the Commons (components/social/commons/commonsFonts.ts)
    Gloock: face('Gloock'),
    Onest: face('Onest'),
    Geist_Mono: face('Geist Mono'),
    // Sports — the Hand-Turned Scoreboard (components/sports/app/shell/scoreboardFonts.ts)
    Sofia_Sans: face('Sofia Sans'),
    Sofia_Sans_Condensed: face('Sofia Sans Condensed'),
    Sofia_Sans_Extra_Condensed: face('Sofia Sans Extra Condensed'),
    // Earth, the Flag Line (components/environment/flag/flagFonts.ts)
    Atkinson_Hyperlegible_Next: face('Atkinson Hyperlegible Next'),
    Atkinson_Hyperlegible_Mono: face('Atkinson Hyperlegible Mono'),
    // Sports — team pages (components/sports/app/team/teamFonts.ts)
    Graduate: face('Graduate'),
    // Board — the Cork Wall (components/board/wall/wallFonts.ts)
    Reenie_Beanie: face('Reenie Beanie'),
    Nunito_Sans: face('Nunito Sans'),
    Overpass_Mono: face('Overpass Mono'),
    // Photos — the Darkroom (components/photos/darkroom/darkroomFonts.ts)
    IBM_Plex_Sans_Condensed: face('IBM Plex Sans Condensed'),
    Hanken_Grotesk: face('Hanken Grotesk'),
    Chivo_Mono: face('Chivo Mono'),
    Spectral: face('Spectral'),
    // Graph — the Star Chart (components/graph/sky/skyFonts.ts)
    IM_Fell_English: face('IM Fell English'),
    Sora: face('Sora'),
    Space_Mono: face('Space Mono'),
    // Writing — the Galley (components/creative-writing/galley/fonts.ts)
    Literata: face('Literata'),
    // DTUs — the Binder (components/dtus/binder/binderFonts.ts)
    Bricolage_Grotesque: face('Bricolage Grotesque'),
    Outfit: face('Outfit'),
    Fragment_Mono: face('Fragment Mono'),
    // Podcast — the Transcript Page (components/podcast/press/pressFonts.ts)
    DM_Serif_Display: face('DM Serif Display'),
    Archivo: face('Archivo'),
    DM_Mono: face('DM Mono'),
    // ConKay — the Workshop (components/conkay/workshop/workshopFonts.ts)
    Chakra_Petch: face('Chakra Petch'),
    // Retail — The Stall (components/retail/app/stallFonts.ts)
    Permanent_Marker: face('Permanent Marker'),
    Caveat: face('Caveat'),
    Courier_Prime: face('Courier Prime'),
    // Studio — The Booth (components/studio/booth/boothFonts.ts)
    Bebas_Neue: face('Bebas Neue'),
    Gochi_Hand: face('Gochi Hand'),
    Share_Tech_Mono: face('Share Tech Mono'),
    // Music — Liner Notes (components/music/liner/linerFonts.ts)
    Fraunces: face('Fraunces'),
    // Mind — The Cairn (components/mind/cairn/cairnFonts.ts)
    Recursive: face('Recursive'),
    Inter_Tight: face('Inter Tight'),
    Architects_Daughter: face('Architects Daughter'),
    IBM_Plex_Mono: face('IBM Plex Mono'),
    // Healthcare — the Medicine Cabinet (components/healthcare/cabinet/cabinetFonts.ts)
    IBM_Plex_Serif: face('IBM Plex Serif'),
    // Code — Proof (components/code/proof/proofFonts.ts)
    Geist: face('Geist'),
    Geist_Mono: face('Geist Mono'),
    // News — The Situation Room (components/news/room/roomFonts.ts)
    Barlow: face('Barlow'),
    Saira_Condensed: face('Saira Condensed'),
    Albert_Sans: face('Albert Sans'),
    Spline_Sans_Mono: face('Spline Sans Mono'),
    Barlow_Condensed: face('Barlow Condensed'),
    Azeret_Mono: face('Azeret Mono'),
    // Market — The Auction House (components/market/house/houseFonts.ts)
    Cormorant_Garamond: face('Cormorant Garamond'),
    Jost: face('Jost'),
    // Art — The Atelier (components/art/atelier/atelierFonts.ts)
    Young_Serif: face('Young Serif'),
    Work_Sans: face('Work Sans'),
    // Chat — The Notebook (components/chat/notebook/notebookFonts.ts)
    Newsreader: face('Newsreader'),
    Instrument_Sans: face('Instrument Sans'),
    Kalam: face('Kalam'),
    // Chambers — Legal (components/legal/chambers/chambersFonts.ts)
    Crimson_Pro: face('Crimson Pro'),
    Schibsted_Grotesk: face('Schibsted Grotesk'),
    Anonymous_Pro: face('Anonymous Pro'),
    // HR — the Punch Clock (components/hr/app/punchclockFonts.ts)
    Big_Shoulders: face('Big Shoulders'),
    Mulish: face('Mulish'),
    Sometype_Mono: face('Sometype Mono'),
    // Operations — the Departure Board (components/operations/app/departureFonts.ts)
    Archivo_Narrow: face('Archivo Narrow'),
    // Fitness, Paper, Finance and Welding looks (components/lens/skins/*.ts)
    Anton: face('Anton'),
    Rubik: face('Rubik'),
    Roboto_Mono: face('Roboto Mono'),
    Besley: face('Besley'),
    Syne_Mono: face('Syne Mono'),
    Limelight: face('Limelight'),
    Hind: face('Hind'),
    Fredoka: face('Fredoka'),
  };
});

// This whole DOM-mock block only applies under the jsdom environment. A
// handful of pure-logic test files (no rendering, no DOM) opt into
// `// @vitest-environment node` — e.g. tests/obsidian-vault-export.test.ts,
// which needs a real single-realm Uint8Array for fflate's zipSync/unzipSync
// (jsdom's own Uint8Array global is a distinct realm from Node's, which
// makes fflate's internal `instanceof Uint8Array` checks silently fail —
// a jsdom/vitest artifact, not a product bug: real browsers have exactly
// one Uint8Array realm). setupFiles run for every test file regardless of
// its per-file environment, so this guard keeps the existing jsdom-suite
// behavior byte-for-byte unchanged while letting node-environment files
// load this file without crashing on `window is not defined`.
if (typeof window !== 'undefined') {
  // Mock window.matchMedia
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });

  // Mock IntersectionObserver
  class MockIntersectionObserver {
    observe = vi.fn();
    disconnect = vi.fn();
    unobserve = vi.fn();
  }

  Object.defineProperty(window, 'IntersectionObserver', {
    writable: true,
    value: MockIntersectionObserver,
  });

  // Mock ResizeObserver
  class MockResizeObserver {
    observe = vi.fn();
    disconnect = vi.fn();
    unobserve = vi.fn();
  }

  Object.defineProperty(window, 'ResizeObserver', {
    writable: true,
    value: MockResizeObserver,
  });

  // Mock scrollTo
  Object.defineProperty(window, 'scrollTo', {
    writable: true,
    value: vi.fn(),
  });

  // jsdom doesn't implement Element.scrollIntoView at all (real browsers all
  // do) — any component that keyboard-focuses a row/item and calls
  // `el.scrollIntoView(...)` (e.g. components/ui/DataTable.tsx's roving
  // focus) throws `scrollIntoView is not a function` synchronously inside a
  // passive effect, which React then reports as a component crash even
  // though nothing is actually wrong with the component.
  if (typeof Element.prototype.scrollIntoView !== 'function') {
    Element.prototype.scrollIntoView = vi.fn();
  }

  // jsdom doesn't implement URL.createObjectURL / revokeObjectURL — map components
  // (leaflet/mapbox-ish) call it at module/import time, so without this they throw
  // on import. Polyfill so the import-smoke net + any map test can load them.
  if (typeof window.URL.createObjectURL !== 'function') {
    window.URL.createObjectURL = vi.fn(() => 'blob:mock');
    window.URL.revokeObjectURL = vi.fn();
  }

  // jsdom's File/Blob doesn't implement `.text()` (a standard Blob-interface
  // method every real browser supports) — file-upload components across this
  // codebase (e.g. ExportToolkit's DecryptedArchive, PortabilityPanel) call
  // `file.text()` on the File a user selects. Without this polyfill any test
  // that fires a file input `change` event throws `f.text is not a function`
  // synchronously inside the component's try/catch, which silently looks like
  // a "not valid JSON" parse failure instead of a real environment gap.
  if (typeof File.prototype.text !== 'function') {
    File.prototype.text = function (this: Blob) {
      return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(this);
      });
    };
  }

  // Mock localStorage — a REAL in-memory store (still vi.fn, so .mockReturnValue
  // overrides keep working). The prior bare-vi.fn() stubs never persisted, so any
  // test relying on a getItem/setItem round-trip (avatar compute mode, active
  // world id) failed. Vitest isolates per file, so the store is fresh per file.
  let lsStore: Record<string, string> = {};
  const localStorageMock = {
    getItem: vi.fn((k: string) => (Object.prototype.hasOwnProperty.call(lsStore, k) ? lsStore[k] : null)),
    setItem: vi.fn((k: string, v: unknown) => { lsStore[k] = String(v); }),
    removeItem: vi.fn((k: string) => { delete lsStore[k]; }),
    clear: vi.fn(() => { lsStore = {}; }),
    key: vi.fn((i: number) => Object.keys(lsStore)[i] ?? null),
    get length() { return Object.keys(lsStore).length; },
  };
  Object.defineProperty(window, 'localStorage', {
    value: localStorageMock,
    configurable: true,
  });

  // Reset the backing store between tests.
  beforeEach(() => {
    lsStore = {};
  });
}

// Reset mock call history between tests regardless of environment.
beforeEach(() => {
  vi.clearAllMocks();
});
