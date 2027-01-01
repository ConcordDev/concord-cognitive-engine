// @env-config-ok: feed registry — URLs are the data, by design
/**
 * Feed Sources — Default Feed Registry for All Lenses
 *
 * Each source defines: id, domain, type, url, interval, parser, tags, enabled.
 * These are registered with the feed manager at startup.
 * Admin can enable/disable, adjust intervals, and add custom feeds.
 */

// The Yahoo chart + CoinGecko top-10 URLs are built by lib/market-feed-sources.js (the only module that names
// those hosts); feed-manager reads them through that module's shared cache.
import { yahooChartUrl, COINGECKO_TOP10_URL } from "./market-feed-sources.js";

// ── FINANCE LENS ──────────────────────────────────────────────────────────────

export const FINANCE_FEEDS = [
  {
    id: "finance-yahoo-sp500",
    name: "S&P 500 (Yahoo Finance)",
    domain: "finance",
    type: "json",
    url: yahooChartUrl("^GSPC"),
    interval: 60000,
    parser: "yahoo-finance",
    tags: ["stocks", "market", "sp500", "live"],
    enabled: true,
    headers: { "User-Agent": "ConcordOS/2.0" },
  },
  {
    id: "finance-yahoo-nasdaq",
    name: "NASDAQ (Yahoo Finance)",
    domain: "finance",
    type: "json",
    url: yahooChartUrl("^IXIC"),
    interval: 60000,
    parser: "yahoo-finance",
    tags: ["stocks", "market", "nasdaq", "live"],
    enabled: true,
    headers: { "User-Agent": "ConcordOS/2.0" },
  },
  {
    id: "finance-yahoo-dow",
    name: "DOW (Yahoo Finance)",
    domain: "finance",
    type: "json",
    url: yahooChartUrl("^DJI"),
    interval: 60000,
    parser: "yahoo-finance",
    tags: ["stocks", "market", "dow", "live"],
    enabled: true,
    headers: { "User-Agent": "ConcordOS/2.0" },
  },
  {
    id: "finance-coingecko-top10",
    name: "Top Crypto (CoinGecko)",
    domain: "finance",
    type: "json",
    url: COINGECKO_TOP10_URL,
    interval: 60000,
    parser: "coingecko",
    tags: ["crypto", "market", "live"],
    enabled: true,
  },
  {
    id: "finance-fred-rates",
    name: "FRED Interest Rates",
    domain: "finance",
    type: "json",
    url: "https://api.worldbank.org/v2/country/US/indicator/FR.INR.RINR?format=json&per_page=3&date=2022:2026",
    interval: 86400000,
    parser: "world-bank",
    tags: ["interest-rates", "economics", "federal-reserve"],
    enabled: true,
  },
  {
    id: "finance-sec-edgar",
    name: "SEC EDGAR Recent Filings",
    domain: "finance",
    type: "rss",
    url: "https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=10-K&dateb=&owner=include&count=10&search_text=&action=getcurrent&output=atom",
    interval: 3600000,
    parser: "generic",
    tags: ["sec", "filings", "regulatory"],
    enabled: true,
  },
];

// ── NEWS / JOURNALISM LENS ───────────────────────────────────────────────────

export const NEWS_FEEDS = [
  {
    id: "news-bbc-world",
    name: "BBC World News",
    domain: "news",
    type: "rss",
    url: "https://feeds.bbci.co.uk/news/world/rss.xml",
    interval: 900000,
    tags: ["news", "bbc", "world"],
    enabled: true,
  },
  {
    id: "news-npr-top",
    name: "NPR Top Stories",
    domain: "news",
    type: "rss",
    url: "https://feeds.npr.org/1001/rss.xml",
    interval: 900000,
    tags: ["news", "npr", "us"],
    enabled: true,
  },
  {
    id: "news-techcrunch",
    name: "TechCrunch",
    domain: "news",
    type: "rss",
    url: "https://techcrunch.com/feed/",
    interval: 900000,
    tags: ["news", "tech", "startups"],
    enabled: true,
  },
  {
    id: "news-arstechnica",
    name: "Ars Technica",
    domain: "news",
    type: "rss",
    url: "https://feeds.arstechnica.com/arstechnica/index",
    interval: 900000,
    tags: ["news", "tech", "science"],
    enabled: true,
  },
  {
    id: "news-theverge",
    name: "The Verge",
    domain: "news",
    type: "rss",
    url: "https://www.theverge.com/rss/index.xml",
    interval: 900000,
    tags: ["news", "tech", "culture"],
    enabled: true,
  },
];

// ── SPORTS LENS ──────────────────────────────────────────────────────────────

export const SPORTS_FEEDS = [
  {
    id: "sports-espn-top",
    name: "ESPN Top Headlines",
    domain: "sports",
    type: "rss",
    url: "https://www.espn.com/espn/rss/news",
    interval: 60000,
    tags: ["sports", "espn", "live"],
    enabled: true,
  },
  {
    id: "sports-espn-nba",
    name: "ESPN NBA",
    domain: "sports",
    type: "rss",
    url: "https://www.espn.com/espn/rss/nba/news",
    interval: 60000,
    tags: ["sports", "nba", "basketball"],
    enabled: true,
  },
  {
    id: "sports-espn-nfl",
    name: "ESPN NFL",
    domain: "sports",
    type: "rss",
    url: "https://www.espn.com/espn/rss/nfl/news",
    interval: 60000,
    tags: ["sports", "nfl", "football"],
    enabled: true,
  },
  {
    id: "sports-espn-mlb",
    name: "ESPN MLB",
    domain: "sports",
    type: "rss",
    url: "https://www.espn.com/espn/rss/mlb/news",
    interval: 60000,
    tags: ["sports", "mlb", "baseball"],
    enabled: true,
  },
  {
    id: "sports-espn-nhl",
    name: "ESPN NHL",
    domain: "sports",
    type: "rss",
    url: "https://www.espn.com/espn/rss/nhl/news",
    interval: 60000,
    tags: ["sports", "nhl", "hockey"],
    enabled: true,
  },
  {
    id: "sports-espn-soccer",
    name: "ESPN Soccer",
    domain: "sports",
    type: "rss",
    url: "https://www.espn.com/espn/rss/soccer/news",
    interval: 60000,
    tags: ["sports", "soccer", "mls", "premier-league"],
    enabled: true,
  },
];

// ── WEATHER / ENVIRONMENTAL LENS ─────────────────────────────────────────────

export const WEATHER_FEEDS = [
  {
    id: "weather-openmeteo-default",
    name: "Open-Meteo Current Weather",
    domain: "weather",
    type: "json",
    // Fetched through lib/weather-feed-sources.js (the shared weather cache); url is the provider's site, for attribution.
    url: "https://open-meteo.com/",
    weather: { lat: 40.7, lon: -74.0, params: { current: "temperature_2m,apparent_temperature,wind_speed_10m,precipitation,weather_code", daily: "temperature_2m_max,temperature_2m_min,precipitation_sum", timezone: "auto" } },
    interval: 1800000,
    parser: "open-meteo",
    tags: ["weather", "forecast", "current"],
    enabled: true,
  },
  {
    id: "weather-noaa-alerts",
    name: "NWS Extreme Weather Alerts",
    domain: "weather",
    type: "rss",
    url: "https://api.weather.gov/alerts/active.atom?severity=Extreme",
    interval: 900000,
    tags: ["weather", "alerts", "severe", "noaa"],
    enabled: true,
  },
  {
    id: "weather-airnow-aqi",
    name: "AirNow Air Quality",
    domain: "weather",
    type: "rss",
    url: "https://www.airnow.gov/rss/aqi-daily.xml",
    interval: 3600000,
    tags: ["air-quality", "aqi", "environment"],
    enabled: false, // AirNow no longer publishes this feed (404). Air quality needs its keyed API.
  },
  {
    id: "weather-usgs-earthquakes",
    name: "USGS Earthquakes (M2.5+, Past Hour)",
    domain: "weather",
    type: "json",
    url: "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_hour.geojson",
    interval: 900000,
    parser: "usgs-earthquake",
    tags: ["earthquake", "seismic", "usgs"],
    enabled: true,
  },
];

// ── MUSIC LENS ───────────────────────────────────────────────────────────────

export const MUSIC_FEEDS = [
  {
    id: "music-pitchfork",
    name: "Pitchfork Reviews",
    domain: "music",
    type: "rss",
    url: "https://pitchfork.com/feed/feed-album-reviews/rss",
    interval: 3600000,
    tags: ["music", "reviews", "albums"],
    enabled: true,
  },
  {
    id: "music-stereogum",
    name: "Stereogum",
    domain: "music",
    type: "rss",
    url: "https://www.stereogum.com/feed/",
    interval: 3600000,
    tags: ["music", "news", "indie"],
    enabled: true,
  },
];

// ── HEALTHCARE LENS ──────────────────────────────────────────────────────────

export const HEALTHCARE_FEEDS = [
  {
    id: "health-who-news",
    name: "WHO News",
    domain: "healthcare",
    type: "rss",
    url: "https://www.who.int/rss-feeds/news-english.xml",
    interval: 86400000,
    tags: ["health", "who", "disease"],
    enabled: true,
  },
  {
    id: "health-fda-recalls",
    name: "FDA Recalls",
    domain: "healthcare",
    type: "rss",
    url: "https://www.fda.gov/about-fda/contact-fda/stay-informed/rss-feeds/recalls/rss.xml",
    interval: 21600000,
    tags: ["health", "fda", "recalls", "safety"],
    enabled: true,
  },
  {
    id: "health-cdc-advisories",
    name: "CDC Newsroom",
    domain: "healthcare",
    type: "rss",
    url: "https://tools.cdc.gov/api/v2/resources/media/132608.rss",
    interval: 86400000,
    tags: ["health", "cdc", "advisories"],
    enabled: true,
  },
  {
    id: "health-sciencedaily",
    name: "ScienceDaily Health & Medicine",
    domain: "healthcare",
    type: "rss",
    url: "https://www.sciencedaily.com/rss/health_medicine.xml",
    interval: 86400000,
    tags: ["health", "research", "medical"],
    enabled: true,
  },
];

// ── LEGAL LENS ───────────────────────────────────────────────────────────────

export const LEGAL_FEEDS = [
  {
    id: "legal-scotusblog",
    name: "SCOTUSblog",
    domain: "legal",
    type: "rss",
    url: "https://www.scotusblog.com/feed/",
    interval: 3600000,
    tags: ["legal", "scotus", "supreme-court"],
    enabled: true,
  },
  {
    id: "legal-lawfare",
    name: "Lawfare Blog",
    domain: "legal",
    type: "rss",
    url: "https://www.lawfaremedia.org/feed",
    interval: 3600000,
    tags: ["legal", "national-security", "policy"],
    enabled: false, // The site refuses automated readers (403).
  },
  {
    id: "legal-federal-register",
    name: "Federal Register (New Rules)",
    domain: "legal",
    type: "rss",
    url: "https://www.federalregister.gov/api/v1/documents.rss?conditions%5Btype%5D%5B%5D=RULE",
    interval: 86400000,
    tags: ["legal", "regulations", "federal-register"],
    enabled: true,
  },
];

// ── REAL ESTATE LENS ─────────────────────────────────────────────────────────

export const REAL_ESTATE_FEEDS = [
  {
    id: "realestate-fred-housing",
    name: "FRED Housing Price Index",
    domain: "real-estate",
    type: "json",
    url: "https://api.worldbank.org/v2/country/US/indicator/FP.CPI.TOTL.ZG?format=json&per_page=5&date=2020:2026",
    interval: 2592000000,
    parser: "world-bank",
    tags: ["real-estate", "housing", "prices"],
    enabled: true,
  },
];

// ── TRADES LENS ──────────────────────────────────────────────────────────────

export const TRADES_FEEDS = [
  {
    id: "trades-dol-news",
    name: "US Department of Labor News",
    domain: "trades",
    type: "rss",
    url: "https://www.dol.gov/rss/releases.xml",
    interval: 86400000,
    tags: ["trades", "labor", "safety"],
    enabled: true,
  },
];

// ── AGRICULTURE LENS ─────────────────────────────────────────────────────────

export const AGRICULTURE_FEEDS = [
  {
    id: "ag-usda-research",
    name: "USDA Agricultural Research News",
    domain: "agriculture",
    type: "rss",
    url: "https://www.ars.usda.gov/news-events/rss/",
    interval: 86400000,
    tags: ["agriculture", "usda", "crops", "research"],
    enabled: true,
  },
  {
    id: "ag-sciencedaily",
    name: "ScienceDaily Agriculture & Food",
    domain: "agriculture",
    type: "rss",
    url: "https://www.sciencedaily.com/rss/plants_animals/agriculture_and_food.xml",
    interval: 21600000,
    tags: ["agriculture", "food", "research"],
    enabled: true,
  },
];

// ── ENERGY LENS ──────────────────────────────────────────────────────────────

export const ENERGY_FEEDS = [
  {
    id: "energy-eia-news",
    name: "EIA Today in Energy",
    domain: "energy",
    type: "rss",
    url: "https://www.eia.gov/rss/todayinenergy.xml",
    interval: 86400000,
    tags: ["energy", "eia", "oil", "gas", "electricity"],
    enabled: true,
  },
  {
    id: "energy-doe-news",
    name: "US Department of Energy News",
    domain: "energy",
    type: "rss",
    url: "https://www.energy.gov/rss.xml",
    interval: 86400000,
    tags: ["energy", "doe", "policy"],
    enabled: true,
  },
];

// ── SCIENCE / RESEARCH LENS ─────────────────────────────────────────────────

export const SCIENCE_FEEDS = [
  {
    id: "science-arxiv-cs-ai",
    name: "arXiv CS.AI",
    domain: "science",
    type: "rss",
    url: "https://export.arxiv.org/api/query?search_query=cat:cs.AI&sortBy=submittedDate&sortOrder=descending&max_results=10",
    interval: 21600000,
    tags: ["science", "arxiv", "ai", "cs"],
    enabled: true,
  },
  {
    id: "science-arxiv-cs-lg",
    name: "arXiv CS.LG (Machine Learning)",
    domain: "science",
    type: "rss",
    url: "https://export.arxiv.org/api/query?search_query=cat:cs.LG&sortBy=submittedDate&sortOrder=descending&max_results=10",
    interval: 21600000,
    tags: ["science", "arxiv", "ml", "cs"],
    enabled: true,
  },
  {
    id: "science-arxiv-physics",
    name: "arXiv Physics",
    domain: "science",
    type: "rss",
    url: "https://export.arxiv.org/api/query?search_query=cat:physics.*&sortBy=submittedDate&sortOrder=descending&max_results=10",
    interval: 21600000,
    tags: ["science", "arxiv", "physics"],
    enabled: true,
  },
  {
    id: "science-arxiv-math",
    name: "arXiv Math",
    domain: "science",
    type: "rss",
    url: "https://export.arxiv.org/api/query?search_query=cat:math.*&sortBy=submittedDate&sortOrder=descending&max_results=10",
    interval: 21600000,
    tags: ["science", "arxiv", "math"],
    enabled: true,
  },
  {
    id: "science-nature-news",
    name: "Nature News",
    domain: "science",
    type: "rss",
    url: "https://www.nature.com/nature.rss",
    interval: 86400000,
    tags: ["science", "nature", "research"],
    enabled: true,
  },
];

// ── SPACE / ASTRONOMY LENS ──────────────────────────────────────────────────

export const SPACE_FEEDS = [
  {
    id: "space-nasa-apod",
    name: "NASA Astronomy Picture of the Day",
    domain: "space",
    type: "json",
    url: "https://api.nasa.gov/planetary/apod?api_key=DEMO_KEY",
    interval: 86400000,
    parser: "nasa-apod",
    tags: ["space", "nasa", "astronomy", "apod"],
    enabled: true,
  },
  {
    id: "space-spaceflight-now",
    name: "SpaceFlight Now Launch Schedule",
    domain: "space",
    type: "rss",
    url: "https://spaceflightnow.com/feed/",
    interval: 21600000,
    tags: ["space", "launches", "rockets"],
    enabled: true,
  },
  {
    id: "space-noaa-spaceweather",
    name: "NOAA Space Weather Alerts",
    domain: "space",
    type: "json",
    url: "https://services.swpc.noaa.gov/products/alerts.json",
    interval: 3600000,
    parser: "swpc-alerts",
    tags: ["space", "solar", "geomagnetic", "noaa"],
    enabled: true,
  },
];

// ── TECHNOLOGY / CODE LENS ──────────────────────────────────────────────────

export const TECHNOLOGY_FEEDS = [
  {
    id: "tech-hackernews-top",
    name: "Hacker News Top Stories",
    domain: "technology",
    type: "json",
    url: "https://hacker-news.firebaseio.com/v0/topstories.json",
    interval: 1800000,
    parser: "hackernews",
    tags: ["tech", "hackernews", "programming"],
    enabled: true,
    // Note: HN requires fetching individual stories after getting IDs
    // The parser handles the top-level array of IDs; we fetch details separately
  },
  {
    id: "tech-devto-top",
    name: "Dev.to Top Posts",
    domain: "technology",
    type: "rss",
    url: "https://dev.to/feed",
    interval: 3600000,
    tags: ["tech", "devto", "programming"],
    enabled: true,
  },
];

// ── ENVIRONMENTAL LENS ──────────────────────────────────────────────────────

export const ENVIRONMENTAL_FEEDS = [
  {
    id: "env-nasa-earth",
    name: "NASA Earth Observatory",
    domain: "environment",
    type: "rss",
    url: "https://earthobservatory.nasa.gov/feeds/earth-observatory.rss",
    interval: 86400000,
    tags: ["environment", "earth", "nasa", "climate"],
    enabled: true,
  },
  {
    id: "env-sciencedaily-water",
    name: "ScienceDaily Water",
    domain: "environment",
    type: "rss",
    url: "https://www.sciencedaily.com/rss/earth_climate/water.xml",
    interval: 86400000,
    tags: ["environment", "water", "research"],
    enabled: true,
  },
];

// ── GEOLOGY LENS ────────────────────────────────────────────────────────────

export const GEOLOGY_FEEDS = [
  {
    id: "geology-usgs-quakes-significant",
    name: "USGS Significant Earthquakes",
    domain: "geology",
    type: "json",
    url: "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/significant_day.geojson",
    interval: 300000,
    parser: "usgs-earthquake",
    tags: ["geology", "earthquake", "seismic", "significant"],
    enabled: true,
  },
  {
    id: "geology-usgs-quakes-all",
    name: "USGS All M4.5+ Earthquakes (Past Day)",
    domain: "geology",
    type: "json",
    url: "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson",
    interval: 300000,
    parser: "usgs-earthquake",
    tags: ["geology", "earthquake", "seismic"],
    enabled: true,
  },
  {
    id: "geology-volcano-alerts",
    name: "USGS Volcano Alerts",
    domain: "geology",
    type: "rss",
    url: "https://volcanoes.usgs.gov/rss/vhpcaprss.xml",
    interval: 3600000,
    tags: ["geology", "volcano", "alerts", "usgs"],
    enabled: true,
  },
];

// ── OCEAN LENS ──────────────────────────────────────────────────────────────

export const OCEAN_FEEDS = [
  {
    id: "ocean-noaa-news",
    name: "NOAA News",
    domain: "ocean",
    type: "rss",
    url: "https://www.noaa.gov/rss.xml",
    interval: 86400000,
    tags: ["ocean", "noaa", "marine"],
    enabled: true,
  },
];

// ── TRANSPORTATION LENS ─────────────────────────────────────────────────────

export const TRANSPORTATION_FEEDS = [
  {
    id: "transport-sciencedaily-aviation",
    name: "ScienceDaily Aviation",
    domain: "transportation",
    type: "rss",
    url: "https://www.sciencedaily.com/rss/matter_energy/aviation.xml",
    interval: 86400000,
    tags: ["transportation", "aviation", "research"],
    enabled: true,
  },
];

// ── GLOBAL LENS ─────────────────────────────────────────────────────────────

export const GLOBAL_FEEDS = [
  {
    id: "global-worldbank-data",
    name: "World Bank GDP Data",
    domain: "global",
    type: "json",
    url: "https://api.worldbank.org/v2/country/all/indicator/NY.GDP.MKTP.CD?format=json&per_page=20&date=2022:2026",
    interval: 2592000000,
    parser: "world-bank",
    tags: ["global", "economics", "gdp", "world-bank"],
    enabled: true,
  },
  {
    id: "global-owid-news",
    name: "Our World in Data",
    domain: "global",
    type: "rss",
    url: "https://ourworldindata.org/atom.xml",
    interval: 86400000,
    tags: ["global", "data", "research", "development"],
    enabled: true,
  },
];

// ══════════════════════════════════════════════════════════════════════════════
// DOMAIN → LENS ID MAPPING
// Maps feed domain names to their corresponding lens registry IDs.
// Divergences: weather→environment, technology→code, real-estate→realestate,
//              transportation→logistics, environment→environment (same)
// ══════════════════════════════════════════════════════════════════════════════

export const DOMAIN_TO_LENS_ID = {
  "finance":        "finance",
  "news":           "news",
  "sports":         "sports",
  "weather":        "environment",
  "music":          "music",
  "healthcare":     "healthcare",
  "legal":          "legal",
  "real-estate":    "realestate",
  "trades":         "trades",
  "agriculture":    "agriculture",
  "energy":         "energy",
  "science":        "science",
  "space":          "space",
  "technology":     "code",
  "environment":    "environment",
  "geology":        "geology",
  "ocean":          "ocean",
  "transportation": "logistics",
  "global":         "global",
};

// ══════════════════════════════════════════════════════════════════════════════
// AGGREGATED EXPORT
// lensId is injected from DOMAIN_TO_LENS_ID so the feed-manager can scope DTUs
// to the correct lens feed without touching individual source definitions.
// ══════════════════════════════════════════════════════════════════════════════

export const ALL_DEFAULT_FEEDS = [
  ...FINANCE_FEEDS,
  ...NEWS_FEEDS,
  ...SPORTS_FEEDS,
  ...WEATHER_FEEDS,
  ...MUSIC_FEEDS,
  ...HEALTHCARE_FEEDS,
  ...LEGAL_FEEDS,
  ...REAL_ESTATE_FEEDS,
  ...TRADES_FEEDS,
  ...AGRICULTURE_FEEDS,
  ...ENERGY_FEEDS,
  ...SCIENCE_FEEDS,
  ...SPACE_FEEDS,
  ...TECHNOLOGY_FEEDS,
  ...ENVIRONMENTAL_FEEDS,
  ...GEOLOGY_FEEDS,
  ...OCEAN_FEEDS,
  ...TRANSPORTATION_FEEDS,
  ...GLOBAL_FEEDS,
].map(f => ({ ...f, lensId: f.lensId ?? DOMAIN_TO_LENS_ID[f.domain] ?? f.domain }));

export const FEED_DOMAINS = [
  "finance", "news", "sports", "weather", "music",
  "healthcare", "legal", "real-estate", "trades",
  "agriculture", "energy", "science", "space",
  "technology", "environment", "geology", "ocean",
  "transportation", "global",
];

export default ALL_DEFAULT_FEEDS;
