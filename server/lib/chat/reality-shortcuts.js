/**
 * Which chat messages take the no-model shortcuts: the weather lookup and the
 * clock. The shortcuts answer instantly, so firing on the wrong message is
 * worse than missing: "What temperature should I set the bed to for PLA?"
 * came back as the weather in Plano, Texas, and a printing question that also
 * asked for the date got only the date. These are the tests server.js uses.
 */

// "Generate an image of a red fox in fresh snow" is not a weather question.
const CREATIVE_ASK_RE = /\b(image|picture|photo|drawing|draw|paint|painting|illustrat\w*|render|wallpaper|sketch|logo|song|poem|story|lyrics|haiku|music|recipe)\b/i;
// "The average temperature was 70 on day 1 and 80 on day 2. What was the mean?" is a stats problem.
const STATS_WORD_PROBLEM_RE = /\b(?:average|mean|median|standard deviation|variance)\b/i;

// Always a weather question (minus the two exceptions above).
const STRONG_RE = /\b(weather|forecast)\b/i;
// A weather question only when something else says so.
const SOFT_RE = /\b(temperature|temp|temps|rain|raining|rainy|snow|snowing|snowy|wind|windy)\b/i;
// Other things that have a temperature, or get rained on in a recipe.
const OTHER_SUBJECT_RE = /\b(nozzle|hotend|hot end|bed|print|printing|printer|filament|pla|petg|abs|tpu|asa|resin|oven|bake|baking|cook|cooking|roast|roasting|grill|grilling|smoker|fry|frying|meat|chicken|beef|pork|steak|fish|turkey|internal|engine|coolant|oil|cpu|gpu|laptop|fever|body|thermometer|baby|reaction|boiling|melting|freezing point|solder|soldering|kiln|glaze|brew|brewing|ferment\w*|yeast|dough|proof|wine|beer|water heater|pool|aquarium|tank|sous vide|incubat\w*|fridge|freezer|wash|laundry|iron|annealing|weld\w*|tempering|chocolate|candy|sugar|milk|coffee|tea)\b/i;
// What makes a soft word about the sky.
const WEATHER_SENSE_RE = new RegExp([
  "\\b(outside|outdoors|today|tonight|tomorrow|this (morning|afternoon|evening|week|weekend)|right now|currently|later)\\b",
  "\\b(will it|is it going to|is it|gonna|chance of)\\b[^?.!]*\\b(rain|snow|windy|wind)\\b",
  "\\b(in|at|near|around)\\s+[A-Z][a-z]", // a place name: "in Paris", "at Lake Placid" (not "for PLA")
].join("|"));

export function isWeatherQuery(raw) {
  const s = String(raw || "");
  if (!s.trim()) return false;
  if (CREATIVE_ASK_RE.test(s)) return false;
  if (STATS_WORD_PROBLEM_RE.test(s) && (s.match(/\d+(?:\.\d+)?/g) || []).length >= 2) return false;
  if (STRONG_RE.test(s)) return true;
  if (!SOFT_RE.test(s)) return false;
  if (OTHER_SUBJECT_RE.test(s)) return false;
  const words = s.trim().split(/\s+/).length;
  // "temperature?" / "is it windy" with nothing else to be about.
  if (words <= 3) return true;
  return WEATHER_SENSE_RE.test(s);
}

const TIME_PHRASE_RE = /\b(what time|current time|time is it|date today|today'?s date|what(?:'?s| is) the date|what day|day is it)\b/i;

/**
 * The clock shortcut answers only a message that is just a time or date
 * question. One that asks something else too goes to the model, which is
 * told today's date anyway.
 */
export function isTimeQuery(raw) {
  const s = String(raw || "");
  const low = s.toLowerCase();
  if (low.includes("time complexity") || low.includes("runtime")) return false;
  if (!TIME_PHRASE_RE.test(s)) return false;
  // More than one question, or a long message, is about more than the clock.
  if ((s.match(/\?/g) || []).length > 1) return false;
  const rest = s.replace(TIME_PHRASE_RE, " ").replace(/\b(hey|hi|please|now|right|so|in|the|it|is|and|what'?s|what|today|tell me|can you|could you|do you know)\b/gi, " ").replace(/[^a-z0-9]+/gi, " ").trim();
  const restWords = rest ? rest.split(/\s+/).length : 0;
  return restWords <= 3;
}
