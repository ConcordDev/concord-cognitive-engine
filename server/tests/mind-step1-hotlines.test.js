// Mind step 1 (dossier issues 19, 20): hotline numbers are valid dial strings,
// "then press N" is words beside the number, and the list says when it was checked.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerMentalhealthActions from "../domains/mentalhealth.js";

const ACTIONS = new Map();
before(() => registerMentalhealthActions((d, n, fn) => ACTIONS.set(`${d}.${n}`, fn)));
const hot = (country) => ACTIONS.get("mental-health.crisis-hotlines")({}, {}, { country });

describe("crisis hotlines", () => {
  it("every US phone is only digits, spaces and dashes (dialable)", () => {
    const r = hot("US").result;
    for (const [k, h] of Object.entries(r.hotlines)) {
      if (h.phone) assert.match(h.phone, /^[0-9][0-9 \-]*$/, `${k}: ${h.phone}`);
    }
  });
  it("veterans and Spanish lines dial 988 and say which button to press", () => {
    const { veterans, spanish } = hot("US").result.hotlines;
    assert.equal(veterans.phone, "988");
    assert.equal(veterans.then, "then press 1");
    assert.equal(spanish.phone, "988");
    assert.equal(spanish.then, "then press 2");
  });
  it("carries a last-checked date and the findahelpline fallback", () => {
    const r = hot("UK").result;
    assert.match(r.lastChecked, /^\d{4}-\d{2}-\d{2}$/);
    assert.match(r.fallback, /findahelpline\.com/);
  });
});
