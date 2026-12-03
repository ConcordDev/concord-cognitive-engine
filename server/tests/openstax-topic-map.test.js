// Five-gap item, gap 3: OpenStax matching was by words alone. The desk's
// run: "beam deflection bending stress" returned an electron-deflection
// section; "impact toughness polymer" returned Colloids. The per-topic
// source map (TOPIC_SOURCES) names each engineering topic's companion
// terms, preferred sections and known trap sections; scorePage applies it
// when a query maps to a topic, and leaves unmapped queries untouched.
import { test } from "node:test";
import assert from "node:assert/strict";
import { queryTerms, scorePage, topicForQuery, TOPIC_SOURCES } from "../lib/openstax-lookup.js";

const rep = (s, n) => Array(n).fill(s).join(" ");

const ELECTRON = {
  t: "Deflection of Electrons in an Electric Field",
  x: rep("the deflection of the electron beam increases as the electron passes the plates; deflection deflection deflection", 3),
};
const ELASTICITY = {
  t: "Stress, Strain, and Elastic Moduli",
  x: "for a beam under bending, the stress varies through the section; strain follows the elastic modulus, and the deflection of the beam depends on the moment of inertia. tensile stress and shear stress both appear.",
};
const COLLOIDS = {
  t: "Colloids",
  x: rep("a colloid is a mixture with polymer sized particles dispersed; polymer colloids and polymer suspensions scatter light", 2),
};
const POLYMER_PROPS = {
  t: "Elasticity and Material Properties",
  x: "the toughness of a polymer under impact depends on its elastic modulus; tensile stress, strain at fracture and impact toughness are tabulated for common polymers.",
};

test("the desk's beam failure: electron deflection no longer scores for a beam question", () => {
  const q = "beam deflection bending stress";
  const topic = topicForQuery(q);
  assert.equal(topic?.id, "beam-mechanics");
  const terms = queryTerms(q);
  assert.equal(scorePage(ELECTRON, terms, topic), 0);
  assert.ok(scorePage(ELASTICITY, terms, topic) > 0);
});

test("the desk's polymer failure: Colloids no longer scores for a toughness question", () => {
  const q = "impact toughness polymer";
  const topic = topicForQuery(q);
  assert.equal(topic?.id, "polymer-materials");
  const terms = queryTerms(q);
  assert.equal(scorePage(COLLOIDS, terms, topic), 0);
  assert.ok(scorePage(POLYMER_PROPS, terms, topic) > scorePage(COLLOIDS, terms, topic));
});

test("a page that shares a word but none of the topic's language scores zero", () => {
  const topic = topicForQuery("beam deflection bending stress");
  const offTopic = { t: "Rivers and Floods", x: rep("the deflection of the river beam of sunlight", 2) };
  assert.equal(scorePage(offTopic, queryTerms("beam deflection bending stress"), topic), 0);
});

test("an electron question is not claimed by the beam topic", () => {
  assert.equal(topicForQuery("electron deflection in an electric field"), null);
  assert.equal(topicForQuery("photosynthesis in plants"), null);
});

test("unmapped scoring is byte-for-byte the old rule", () => {
  const terms = queryTerms("beam deflection bending stress");
  // Old rule by hand: distinct^2*20 + titleHits*25 + hits (capped 15/term).
  const row = ELASTICITY;
  const lower = row.x.toLowerCase(); const title = row.t.toLowerCase();
  let distinct = 0; let hits = 0; let titleHits = 0;
  for (const t of terms) {
    let c = 0; let i = lower.indexOf(t);
    while (i !== -1 && c < 50) { c++; i = lower.indexOf(t, i + t.length); }
    if (c) { distinct++; hits += Math.min(c, 15); }
    if (title.includes(t)) titleHits++;
  }
  const expected = distinct * distinct * 20 + titleHits * 25 + hits;
  assert.equal(scorePage(row, terms), expected);
  assert.equal(scorePage(row, terms, null), expected);
});

test("the map is data: every topic carries require + demote lists", () => {
  assert.ok(TOPIC_SOURCES.length >= 2);
  for (const t of TOPIC_SOURCES) {
    assert.ok(t.require.length >= 3, t.id);
    assert.ok(t.demoteSections.length >= 1, t.id);
  }
});
