// Domain-parity tests stub `globalThis.fetch` per test. The domains no longer
// call it: every live feed goes through the shared feed caches
// (lib/*-feed-sources.js, lib/external-fetch.js) and lands in the SSRF-guarded
// lib/public-fetch.js, which under test is blocked by the no-egress preload.
//
// useFeedFetchStub() routes public-fetch's test transport to whatever
// globalThis.fetch is at call time (so each test's own stub answers), and
// starts every test with cold caches so one test's answer, or a back-off
// left by a failure, never leaks into the next. Call it once at file top level.
import { beforeEach, after } from "node:test";
import { __setPublicFetchTestTransport } from "../../lib/public-fetch.js";
import { _resetWeatherFeedForTests } from "../../lib/weather-feed-sources.js";
import { _resetMarketFeedForTests } from "../../lib/market-feed-sources.js";
import { _resetPublicDataForTests } from "../../lib/public-data-sources.js";
import { _resetPublicLookupForTests } from "../../lib/public-lookup-sources.js";
import { _resetGithubFeedForTests } from "../../lib/github-feed-sources.js";
import { _resetFoodFeedForTests } from "../../lib/food-feed-sources.js";
import { _resetGeoFeedForTests } from "../../lib/geo-feed-sources.js";
import { clearExternalFetchCache } from "../../lib/external-fetch.js";

const viaGlobalFetch = (url, init) => globalThis.fetch(url, init);

/** Cold caches + no module transport: every feed falls through to public-fetch. */
export function coldFeeds() {
  // Each reset clears the shared feed-cache registry; every module
  // re-registers its sources on its next call.
  _resetWeatherFeedForTests();
  _resetMarketFeedForTests();
  _resetPublicDataForTests();
  _resetPublicLookupForTests();
  _resetGithubFeedForTests();
  _resetFoodFeedForTests();
  _resetGeoFeedForTests();
  clearExternalFetchCache();
  __setPublicFetchTestTransport(viaGlobalFetch);
}

export function useFeedFetchStub() {
  beforeEach(coldFeeds);
  after(() => { __setPublicFetchTestTransport(null); });
}
