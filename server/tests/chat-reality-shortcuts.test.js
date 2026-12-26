// Which chat messages take the weather and clock shortcuts.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isWeatherQuery, isTimeQuery } from "../lib/chat/reality-shortcuts.js";

describe("isWeatherQuery", () => {
  it("leaves questions about other things with a temperature to the model", () => {
    for (const q of [
      "What temperature should I set the bed to for PLA?",
      "Nozzle and bed temperature for PETG to start with?",
      "What internal temperature is chicken done at?",
      "Oven temperature for sourdough?",
      "My CPU temp hits 95, is that bad?",
      "What temperature is a fever for a baby?",
      "Generate an image of a red fox in fresh snow",
      "The average temperature was 70 on day 1 and 80 on day 2. What was the mean?",
      "How does temperature affect a chemical reaction rate in water?",
    ]) assert.equal(isWeatherQuery(q), false, q);
  });
  it("still sends real weather questions to the weather lookup", () => {
    for (const q of [
      "What's the weather in Poughkeepsie?",
      "forecast for tomorrow",
      "Will it rain tomorrow?",
      "Is it going to snow this weekend?",
      "What's the temperature outside?",
      "temperature in Paris right now",
      "temperature?",
      "is it windy",
    ]) assert.equal(isWeatherQuery(q), true, q);
  });
});

describe("isTimeQuery", () => {
  it("answers a plain time or date question from the clock", () => {
    for (const q of ["What time is it?", "what's today's date", "What day is it today?", "hey what time is it right now"]) {
      assert.equal(isTimeQuery(q), true, q);
    }
  });
  it("sends a message that asks something else too to the model", () => {
    for (const q of [
      "I mostly print PETG on a 0.4 mm nozzle. What nozzle and bed temperature should I start with, and what's today's date?",
      "What day is it? And what should I cook tonight?",
      "What is the time complexity of quicksort?",
      "Plan my week starting from today's date with three gym days",
    ]) assert.equal(isTimeQuery(q), false, q);
  });
});
