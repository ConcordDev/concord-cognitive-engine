/**
 * Reads a request for music in the person's own words: the style, mood, tempo,
 * key, length, instruments and tune they asked for. Pure; no model call.
 *
 * What the words say wins over what a caller guessed, and anything that can't
 * be done (singing, a style with no groove) comes back in `notes` to be said
 * out loud rather than quietly swapped.
 */

/** [words, groove, what to call it, changes]. First match wins, so the exact styles come before the broad ones. */
const STYLES = [
  [/\blatin trap\b/, "trap", "latin trap"],
  [/\bphonk\b/, "trap", "phonk", { moods: ["dark"], bpm: 150, near: true }],
  [/\bdrill\b/, "drill", "drill"],
  [/\btrap\b|\b808s?\b/, "trap", "trap"],
  [/\blo-?\s?fi\b|\bstudy beats?\b/, "lofi", "lofi"],
  [/\bboom[\s-]?bap\b|\bold[\s-]?school\b|\b90'?s\b[^.]{0,20}\b(?:rap|hip|beat)/, "boom-bap", "boom bap"],
  [/\bneo[\s-]?soul\b/, "neo-soul", "neo soul"],
  [/\br\s?(?:&|n|and)\s?b\b|\brnb\b/, "neo-soul", "r&b"],
  [/\bdeep house\b/, "deep-house", "deep house"],
  [/\bafro[\s-]?house\b|\bamapiano\b/, "amapiano", "amapiano"],
  [/\bafro[\s-]?beats?\b|\bafropop\b|\bhighlife\b/, "afrobeats", "afrobeats"],
  [/\breggaeton\b|\bdembow\b/, "reggaeton", "reggaeton"],
  [/\bdance\s?hall\b/, "reggaeton", "dancehall", { near: true }],
  [/\breggae\b|\bska\b|\bdub\b/, "reggae", "reggae"],
  [/\b(?:uk\s)?garage\b(?!\s?(?:rock|band))|\b2[\s-]?step\b/, "garage", "uk garage"],
  [/\bdrum\s?(?:and|&|n|'n')\s?bass\b|\bd\s?(?:&|n)\s?b\b|\bdnb\b|\bjungle\b|\bbreakcore\b/, "dnb", "drum and bass"],
  [/\bdub[\s-]?step\b/, "dnb", "dubstep", { bpm: 140, near: true }],
  [/\btechno\b|\bindustrial\b|\btrance\b/, "techno", "techno"],
  [/\bsynth[\s-]?wave\b|\bretro[\s-]?wave\b|\bvapor[\s-]?wave\b|\b80'?s\b/, "synthwave", "synthwave"],
  [/\bdisco\b/, "disco", "disco"],
  [/\bfunky?\b/, "funk", "funk"],
  [/\bhouse\b(?!\s(?:party|of))/, "house", "house"],
  [/\bbossa(?:\s?nova)?\b|\bsamba\b/, "bossa", "bossa nova"],
  [/\bsalsa\b|\blatin\b/, "bossa", "latin", { near: true }],
  [/\bjazzy?\b|\bswing\b|\bbig band\b|\bbebop\b/, "swing", "jazz"],
  [/\bblues\b/, "gospel", "blues", { mode: "minor", near: true, lead: "rec:harmonica" }],
  [/\bgospel\b|\bchurch\b|\bworship\b/, "gospel", "gospel"],
  [/\bsoul\b/, "neo-soul", "soul"],
  [/\bcountry\b|\bbluegrass\b/, "folk", "country"],
  [/\bfolk\b|\bacoustic\b|\bsinger[\s-]?songwriter\b/, "folk", "folk"],
  [/\bmetal\b/, "rock", "metal", { near: true, moods: ["aggressive"], bpm: 150 }],
  [/\bpunk\b/, "rock", "punk", { bpm: 170 }],
  [/\bindie\b/, "indie", "indie"],
  [/\brock\b|\bgrunge\b/, "rock", "rock"],
  [/\bcinematic\b|\borchestral?\b|\btrailer\b|\bfilm\b|\bmovie\b|\bboss (?:fight|battle)\b|\bclassical\b/, "epic", "orchestral"],
  [/\bhorror\b|\bsuspense\b|\bthriller\b/, "tension", "tension"],
  [/\bambient\b|\bmeditat\w+\b|\bsleep\b|\bspa\b|\bdrone\b/, "ambient", "ambient"],
  [/\blullaby\b|\bnursery\b|\bkids?\b|\bchildren'?s?\b|\bmusic box\b/, "toy-box", "lullaby"],
  [/\bhip[\s-]?hop\b|\brap\b/, "boom-bap", "hip hop"],
  [/\bedm\b|\belectronic\b|\bdance\b|\bclub\b/, "house", "house"],
  [/\bk-?pop\b|\bpop\b/, "pop", "pop"],
];

/** When only a mood was given, the groove that carries it. */
const MOOD_STYLE = { dark: "trap", aggressive: "trap", sad: "lofi", chill: "lofi", dreamy: "ambient", happy: "pop", hype: "house", epic: "epic", tense: "tension", romantic: "neo-soul", nostalgic: "lofi" };

const MOODS = [
  ["dark", /\bdark(?:er)?\b|\bsinister\b|\bevil\b|\bgritty\b|\bmoody\b|\bgrim\b|\bmenac\w+\b|\bvillain\w*\b/],
  ["sad", /\bsad(?:der)?\b|\bmelanchol\w+\b|\bemotional\b|\bheart\s?br\w+\b|\blonely\b|\bcry\w*\b|\bsomber\b|\bbittersweet\b|\bpain(?:ful)?\b/],
  ["happy", /\bhapp(?:y|ier)\b|\bjoy\w*\b|\bcheer\w*\b|\bupbeat\b|\buplift\w+\b|\bsunny\b|\bfun\b|\bbright(?:er)?\b|\bfeel[\s-]?good\b|\bplayful\b|\bsummer\w*\b/],
  ["chill", /\bchill\w*\b|\brelax\w*\b|\bcalm\w*\b|\bmellow\w*\b|\blaid[\s-]?back\b|\bsoft(?:er)?\b|\bsmooth\w*\b|\bpeaceful\b|\bcozy\b|\blate[\s-]?night\b|\bgentle\b/],
  ["hype", /\bhype\b|\benerg\w+\b|\bparty\b|\bbang(?:er|ing)\b|\bworkout\b|\bgym\b|\bpump\w*\b|\blit\b|\bbounc[ey]\w*\b/],
  ["aggressive", /\baggressive\b|\bhard(?:er)?\b|\bangry\b|\bheavy\b|\bheavier\b|\brage\b|\bbrutal\b/],
  ["epic", /\bepic\b|\bheroic\b|\btriumph\w*\b|\bmassive\b|\bgrand\b(?!\s?piano)/],
  ["dreamy", /\bdream\w*\b|\bethereal\b|\bspac(?:ey|y|e)\b|\bfloat\w*\b|\bhazy\b|\batmospheric\b/],
  ["tense", /\btense\b|\btension\b|\bscary\b|\bcreepy\b|\beerie\b|\bspooky\b|\bsuspens\w+\b|\bhaunt\w+\b/],
  ["romantic", /\bromantic\b|\blove\b(?!\sit)|\bsexy\b|\bsensual\b|\bwedding\b/],
  ["nostalgic", /\bnostalgi\w+\b|\bvintage\b|\bretro\b|\bthrowback\b/],
];
const MINOR_MOODS = new Set(["dark", "sad", "aggressive", "tense"]);
const MAJOR_MOODS = new Set(["happy"]);

/** [words, sound, the part it plays when nothing says otherwise]. Longest names first. */
const INSTRUMENTS = [
  [/\bmusic box\b/, "rec:music-box", "melody"],
  [/\b(?:rhodes|electric piano|e-?piano|ep keys)\b/, "rec:fm-piano", "chords"],
  [/\bfelt piano\b/, "rec:felt-piano", "chords"],
  [/\b(?:honky[\s-]?tonk|bar ?room piano)\b/, "rec:bar-piano", "chords"],
  [/\b(?:piano|keys)\b/, "rec:grand-piano", "chords"],
  [/\bharpsichord\b/, "rec:harpsichord", "chords"],
  [/\borgan\b/, "rec:church-organ", "chords"],
  [/\bmarimba\b/, "rec:marimba", "melody"],
  [/\bvib(?:es|raphone)\b/, "rec:vibraphone", "melody"],
  [/\bxylophone\b/, "rec:xylophone", "melody"],
  [/\b(?:glockenspiel|bells?)\b/, "rec:glockenspiel", "melody"],
  [/\bkalimba\b/, "rec:kalimba", "melody"],
  [/\bbanjo\b/, "rec:strumstick", "chords"],
  [/\b(?:distorted|crunch\w*|heavy|metal|rock) guitars?\b/, "rec:crunch-guitar", "chords"],
  [/\b(?:acoustic|spanish|nylon) guitars?\b/, "rec:archtop", "chords"],
  [/\bjazz guitars?\b/, "rec:jazz-guitar", "chords"],
  [/\b(?:bass guitar|electric bass)\b/, "rec:finger-bass", "bass"],
  [/\bguitars?\b/, "rec:clean-guitar", "chords"],
  [/\b(?:upright|double|stand-?up|acoustic) bass\b/, "rec:upright-bass", "bass"],
  [/\b(?:fuzz\w*|distorted) bass\b/, "rec:fuzz-bass", "bass"],
  [/\b808s?\b(?!\s?(?:drums?|kit))/, "bass-808", "bass"],
  [/\b(?:sub|synth) ?bass\b/, "sub-bass", "bass"],
  [/\bharp\b/, "rec:harp", "melody"],
  [/\b(?:pizzicato|plucked strings)\b/, "rec:plucked-strings", "chords"],
  [/\bstrings?\b/, "rec:strings", "chords"],
  [/\b(?:violins?|fiddle)\b/, "rec:solo-violin", "melody"],
  [/\bviolas?\b/, "rec:violas", "melody"],
  [/\bcellos?\b/, "rec:cellos", "melody"],
  [/\bmuted trumpet\b/, "rec:muted-trumpet", "melody"],
  [/\btrumpets?\b/, "rec:trumpet", "melody"],
  [/\btrombones?\b/, "rec:trombone", "melody"],
  [/\btuba\b/, "rec:tuba", "bass"],
  [/\bfrench horns?\b/, "rec:french-horn", "melody"],
  [/\b(?:brass|horns)\b/, "rec:brass-stabs", "melody"],
  [/\bflutes?\b/, "rec:flute", "melody"],
  [/\bclarinet\b/, "rec:clarinet", "melody"],
  [/\boboe\b/, "rec:oboe", "melody"],
  [/\bbassoon\b/, "rec:bassoon", "melody"],
  [/\balto sax\w*\b/, "rec:alto-sax", "melody"],
  [/\bsax(?:ophone)?s?\b/, "rec:tenor-sax", "melody"],
  [/\bharmonica\b/, "rec:harmonica", "melody"],
  [/\bocarina\b/, "rec:ocarina", "melody"],
  [/\brecorder\b/, "rec:recorder", "melody"],
  [/\b(?:koto|guzheng|zither|dan tranh)\b/, "rec:dan-tranh", "melody"],
  [/\bchoir\b/, "rec:glass-choir", "chords"],
  [/\b(?:pad|pads)\b/, "rec:warm-strings", "chords"],
  [/\bsynth(?:s|esi[sz]er)?(?: lead)?\b(?!\s?(?:bass|wave|pad))/, "saw-lead", "melody"],
];
/** Asked for often, not in the library. Said, never swapped in silence. */
const MISSING = [[/\bsitar\b/, "sitar"], [/\baccordion\b/, "accordion"], [/\bbagpipes?\b/, "bagpipes"], [/\bukulele\b/, "ukulele"], [/\bmandolin\b/, "mandolin"], [/\bsteel (?:drum|pan)s?\b/, "steel pan"], [/\btheremin\b/, "theremin"], [/\bturntables?\b|\bscratch(?:es|ing)\b/, "turntable scratches"]];

const KITS = [
  [/\b808 (?:drums?|kit)\b/, "drums:808"],
  [/\b(?:brush\w*|jazz) (?:drums?|kit)\b/, "drums:kit-jazz"],
  [/\b(?:dusty|vintage|lo-?fi) (?:drums?|kit)\b/, "drums:kit-dusty"],
  [/\b(?:rock|live|acoustic) (?:drums?|kit)\b/, "drums:kit-rock"],
  [/\b(?:hand (?:drums?|percussion)|bongos?|congas?|shakers?|cajon)\b/, "drums:kit-hands"],
  [/\b(?:taiko|war|big|cinematic|trailer) drums?\b/, "drums:kit-cinematic"],
];

const PART_WORDS = { melody: "(?:melod(?:y|ies)|leads?|tune|hook|riff|solo|topline)", chords: "(?:chords?|harmony|harmonies)", bass: "(?:bass(?:line)?|low end)", drums: "(?:drums?|percussion|beat)" };
const PARTS = ["drums", "bass", "chords", "melody"];

const clean = (s) => ` ${String(s ?? "").toLowerCase().replace(/[’`]/g, "'").replace(/[–—]/g, "-").replace(/\s+/g, " ").trim()} `;
const asText = (v) => (Array.isArray(v) ? v.join(", ") : v && typeof v === "object" ? Object.values(v).join(", ") : String(v ?? ""));
const uniq = (xs) => [...new Set(xs)];

/** Is this name turned down in the text ("no drums", "without a piano")? */
const refused = (text, source) => new RegExp(`\\b(?:no|without|minus|remove|drop|take out|lose|cut)\\s+(?:the\\s+|any\\s+|a\\s+|an\\s+)?(?:\\w+\\s+)?(?:${source})`).test(text)
  || new RegExp(`\\btake\\s+(?:the\\s+)?(?:${source})\\s+(?:out|away|off)`).test(text);

function readKey(text, raw = "") {
  // "in A minor", "key of F#", "Bbm", "C# major". A bare "a" is a word, so a letter needs a mode or "key of".
  const m = text.match(/\b(?:in|key(?: of)?:?)\s+(?:the key of\s+)?([a-g])\s?(#|b|sharp|flat)?\s?(minor|major|min|maj|m)\b/)
    || text.match(/\bkey(?: of)?:?\s+([a-g])\s?(#|b|sharp|flat)?(?![a-z])()/)
    || text.match(/(?:^|\s)([a-g])\s?(#|b|sharp|flat)?\s?(minor|major)\b/)
    // "in Bb", "in F#", "in G": a sharp, a flat or a capital makes it a key and not a word.
    || String(raw).replace(/♯/g, "#").replace(/♭/g, "b").match(/\bin (?:([A-Ga-g])([#b])(?![a-z])|([B-G])(?![\w#']))/);
  if (m && !m[1] && m[3] && /^[B-G]$/.test(m[3])) return { key: m[3] };
  if (!m || (m[1] === "a" && !m[2] && /\b(?:in|with|and|make|give|using|as|want|it)\s+a (?:minor|major)\s+(?:key|scale|mode|chord|way|role)/.test(text))) return {};
  const key = m[1].toUpperCase() + (/^(?:#|sharp)$/.test(m[2] || "") ? "#" : /^(?:b|flat)$/.test(m[2] || "") ? "b" : "");
  return { key, ...(/^m/.test(m[3] || "") ? { mode: /^maj/.test(m[3]) ? "major" : "minor" } : {}) };
}

function readLength(text) {
  const bars = text.match(/\b(\d{1,3})[\s-]?bars?\b/);
  if (bars) return { bars: Number(bars[1]) };
  const clock = text.match(/\b(\d):([0-5]\d)\b/);
  if (clock) return { seconds: Number(clock[1]) * 60 + Number(clock[2]) };
  const t = text.match(/\b(\d{1,3}(?:\.\d)?|an?|one|two|three|half a)[\s-]?(seconds?|secs?|minutes?|mins?)\b/);
  if (!t) return {};
  const n = { a: 1, an: 1, one: 1, two: 2, three: 3, "half a": 0.5 }[t[1]] ?? Number(t[1]);
  return { seconds: /^s/.test(t[2]) ? n : n * 60 };
}

const LETTERS = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
/** Notes someone spelled out: "melody: C4 E4 G4 A4", "the notes E D C D E". Needs three or more. */
export function readNotes(text) {
  const run = String(text || "").match(/\b(?:notes?|melody|tune|hook|riff|goes|play(?:ing)?|like)\b[^A-Ga-g\d]{0,14}((?:[A-Ga-g](?:#|b|♯|♭)?\d?(?:[\s,>-]+|$)){3,64})/);
  if (!run) return null;
  const tokens = run[1].trim().split(/[\s,>-]+/).filter(Boolean);
  // Lower-case runs are words ("a b" / "be a") unless every token carries an octave.
  if (!tokens.every((t) => /^[A-G]/.test(t)) && !tokens.every((t) => /\d$/.test(t))) return null;
  let last = 67;
  return tokens.map((t) => {
    const m = t.match(/^([A-Ga-g])(#|b|♯|♭)?(\d)?$/);
    const pc = (LETTERS[m[1].toLowerCase()] + (m[2] === "#" || m[2] === "♯" ? 1 : m[2] ? -1 : 0) + 12) % 12;
    let p = m[3] ? (Number(m[3]) + 1) * 12 + pc : pc + 12 * Math.round((last - pc) / 12);
    p = Math.max(36, Math.min(96, p));
    last = p;
    return p;
  });
}

/** How the tune should move, from words like "simple", "rising", "catchy". */
function readTune(text) {
  const near = text;
  const shape = {};
  if (/\b(?:ris(?:es?|ing)|climb\w*|ascend\w*|goes up|going up)\b/.test(near)) shape.contour = "up";
  else if (/\b(?:fall(?:s|ing)|descend\w*|goes down|going down)\b/.test(near)) shape.contour = "down";
  else if (/\b(?:wav[ey]\w*|up and down|flowing)\b/.test(near)) shape.contour = "wave";
  if (/\b(?:simple|sparse|minimal\w*|few notes|slow melod\w+|spacious|long notes|legato)\b/.test(near)) shape.density = "sparse";
  else if (/\b(?:busy|fast melod\w+|complex|intricate|arpeggi\w+|shred\w*|lots of notes)\b/.test(near)) shape.density = "busy";
  if (/\b(?:catchy|hook\w*|ear ?worm|memorable|repetitive|repeating)\b/.test(near)) shape.repeat = true;
  if (/\bhigh(?:er)?(?:[\s-]pitched)? (?:melod\w+|lead|notes?)\b|\bhigh[\s-]pitched\b/.test(near)) shape.register = 1;
  else if (/\b(?:low(?:er)?|deep) (?:melod\w+|lead|notes?)\b/.test(near)) shape.register = -1;
  return shape;
}

/** Which part a named instrument should play, from the words around it. */
function partFor(text, at, name, usual) {
  const after = text.slice(at + name.length, at + name.length + 24);
  const before = text.slice(Math.max(0, at - 30), at);
  for (const part of ["melody", "bass", "chords"]) {
    if (new RegExp(`^s?\\s(?:\\w+\\s)?${PART_WORDS[part]}\\b`).test(after)) return part;
  }
  if (new RegExp(`${PART_WORDS.melody}\\s(?:\\w+\\s)?(?:on|with|by|played (?:on|by)|from|using)\\s(?:a |an |the )?(?:\\w+\\s)?$`).test(before)) return "melody";
  if (new RegExp(`${PART_WORDS.chords}\\s(?:on|with|by)\\s(?:a |an |the )?(?:\\w+\\s)?$`).test(before)) return "chords";
  return usual;
}

/**
 * @param {object} input
 * @param {string} [input.request]      the person's own words
 * @param {string} [input.genre]
 * @param {string|string[]} [input.mood]
 * @param {string|string[]|object} [input.instruments]
 * @param {string} [input.melody]       what they asked of the tune, or its notes
 * @param {string} [input.key]
 * @param {string} [input.scale]
 * @param {number} [input.bpm]
 * @param {number} [input.bars]
 */
export function readSongBrief(input = {}) {
  const said = clean([input.request, input.prompt].filter(Boolean).join(". "));
  const passed = clean([input.genre, asText(input.mood), asText(input.instruments), asText(input.melody)].filter(Boolean).join(", "));
  const all = `${said}| ${passed}`;
  const notes = [];

  const styleIn = (t) => STYLES.find(([re]) => re.test(t));
  const genreText = clean(input.genre);
  const style = styleIn(said) || styleIn(genreText) || styleIn(clean(asText(input.mood)));
  // The person's own mood words win; a caller's mood only fills a gap.
  const moodsIn = (t) => MOODS.filter(([, re]) => re.test(t)).map(([m]) => m);
  const heard = moodsIn(said);
  const moods = uniq([...(heard.length ? heard : moodsIn(passed)), ...(style?.[3]?.moods || [])]);

  let groove = style?.[1];
  let genre = style?.[2];
  if (!groove) {
    groove = moods.map((m) => MOOD_STYLE[m]).find(Boolean) || "lofi";
    genre = String(input.genre || "").trim().toLowerCase().slice(0, 40) || null;
    if (genre) notes.push(`There is no ${genre} groove yet, so this uses the closest feel to the mood instead.`);
  } else if (style[3]?.near) notes.push(`There is no dedicated ${genre} groove yet, so this is built on the closest one.`);

  // Tempo: a number they said, then a number passed in, then the style's own nudged by "fast"/"slow".
  const n = said.match(/\b(\d{2,3})\s?(?:bpm|beats per minute)\b/) || said.match(/\b(?:tempo|bpm)\s?(?:of|:|at|around)?\s?(\d{2,3})\b/);
  const bpm = n ? Number(n[1]) : Number(input.bpm) || style?.[3]?.bpm || null;
  const pace = /\b(?:slow(?:er|ed)?|downtempo)\b/.test(said) ? -1 : /\b(?:fast(?:er)?|up-?tempo|quick(?:er)?|speed)\b/.test(said) ? 1 : 0;

  const saidKey = readKey(said, `${input.request || ""} ${input.prompt || ""}`);
  const passedKey = String(input.key || "").trim();
  const keyMode = /(?:^|[a-g#b♯♭]\s?)(?:m|min|minor)$/i.test(passedKey) ? "minor" : /maj(?:or)?$/i.test(passedKey) ? "major" : null;
  const moodMode = moods.some((m) => MINOR_MOODS.has(m)) ? "minor" : moods.some((m) => MAJOR_MOODS.has(m)) ? "major" : null;
  const wordMode = /\bminor (?:key|scale|mode|chords?)\b/.test(said) ? "minor" : /\bmajor (?:key|scale|mode|chords?)\b/.test(said) ? "major" : null;
  const scale = String(input.scale || "").toLowerCase();
  const heardMode = moodMode && heard.length ? moodMode : null;
  const mode = saidKey.mode || wordMode || heardMode || keyMode || (scale === "minor" || scale === "major" ? scale : null) || moodMode || style?.[3]?.mode || null;

  // Instruments, each in the part the words give it. A name inside a longer one is not counted twice.
  const sounds = {};
  const extra = [];
  const without = new Set();
  for (const part of PARTS) if (refused(said, PART_WORDS[part])) without.add(part);
  let left = said + (Object.keys(input).includes("instruments") || input.melody ? ` | ${clean(asText(input.instruments))} | ${clean(asText(input.melody))}` : "");
  const named = [];
  const banned = [];
  for (const [re, id, usual] of INSTRUMENTS) {
    const m = left.match(re);
    if (!m) continue;
    const at = m.index;
    if (refused(left, re.source)) banned.push(id);
    else named.push({ id, at, part: partFor(left, at, m[0], usual), usual, word: m[0].trim() });
    left = left.slice(0, at) + "_".repeat(m[0].length) + left.slice(at + m[0].length);
  }
  named.sort((a, b) => a.at - b.at);
  for (const x of named) {
    const other = x.part === "melody" ? "chords" : "melody";
    if (!sounds[x.part]) sounds[x.part] = x.id;
    else if (x.part !== "bass" && !sounds[other]) sounds[other] = x.id;
    else extra.push(x.word);
  }
  if (style?.[3]?.lead && !sounds.melody) sounds.melody = style[3].lead;
  for (const [re, id] of KITS) if (re.test(all) && !sounds.drums) sounds.drums = id;
  if (extra.length) notes.push(`This has room for one instrument on the chords and one on the tune, so ${extra.join(" and ")} didn't fit. Add it as its own track in Studio.`);
  for (const [re, name] of MISSING) if (re.test(said) && !refused(said, re.source)) notes.push(`The library has no ${name} recording, so it isn't in this.`);

  // "just piano", "solo piano", "only drums": leave everything else out.
  const only = said.match(/\b(?:just|only|solo|nothing but|a cappella)\s+(?:a |an |the |some )?(?:\w+\s)?(piano|guitar|drums?|strings|percussion|harp|bass|organ|synth|violin|cello|flute|sax\w*|trumpet)\b/);
  if (only) {
    const keep = /^(?:drum|percussion)/.test(only[1]) ? ["drums"] : only[1] === "bass" ? ["bass"] : ["chords", "melody"];
    for (const part of PARTS) if (!keep.includes(part)) without.add(part);
    const id = named.find((x) => x.word.includes(only[1].slice(0, 3)))?.id;
    if (id && keep.length === 2) { sounds.chords = id; sounds.melody = id; }
  }
  if (without.size === PARTS.length) without.clear();

  if (/\b(?:sing|singing|singer|vocals?|lyrics|rapping|rapper|verse about|acapella)\b/.test(said) && !refused(said, "(?:sing\\w*|vocals?|lyrics|rapp\\w+)")) notes.push("There is no singing or rapping in this: it is an instrumental. Record a voice over it in Studio.");
  if (/\btype beat\b|\b(?:sounds?|style) (?:like|of) (?!a\b|an\b|the\b|it|rain|this)\w+/.test(said)) notes.push("This is an original in that general style, not a copy of any artist.");

  return {
    request: !!input.request, styled: !!style, bpmSaid: !!n || !!(input.bpm && !input.request),
    modeSaid: saidKey.mode || wordMode || heardMode || null, keySaid: !!saidKey.key,
    groove, genre: genre || groove, moods, bpm, pace, mode,
    key: saidKey.key || (passedKey.match(/^([A-Ga-g])([#b♯♭]?)/) ? passedKey[0].toUpperCase() + (passedKey[1] === "#" || passedKey[1] === "♯" ? "#" : /^[b♭]$/.test(passedKey[1] || "") ? "b" : "") : null),
    ...((l) => ({ bars: l.bars || (l.seconds || input.request ? null : Number(input.bars) || null), seconds: l.seconds || null }))(readLength(said)),
    sounds, banned, without: [...without], tune: { ...readTune(all), notes: readNotes(input.melody && !/^(?:melody|notes)/i.test(input.melody) ? `melody ${input.melody}` : input.melody) || readNotes(input.request || input.prompt) },
    notes,
  };
}

const NOT_A_CHANGE = /\b(?:new|another|different|fresh|separate) (?:\w+ ){0,3}(?:one|song|beat|track|tune|instrumental)\b|\b(?:make|write|create|compose|generate|give|build|cook|drop) (?:me |us )?(?:up )?(?:a|an|some|one)\b/;
const PART_NAMES = "(?:drums?|bass|melody|chords?|piano|guitar|strings|lead|tempo|key|bpm|flute|sax\\w*|bells?|808s?|synths?|brass|horns|violin|organ|harp|trumpet)";

/** "make it darker", "same beat but slower", "take the drums out": a change to the last song, not a new one. */
export function isSongChange(text) {
  const t = clean(text);
  if (NOT_A_CHANGE.test(t)) return false;
  return /\b(?:make|turn|get|slow|speed) (?:it|this|that|the (?:beat|song|track|tune|melody|drums|bass|chords|tempo))\b/.test(t)
    || /\b(?:same|that|this|my last|the) (?:\w+ )?(?:beat|song|track|tune|one)\b[^.]{0,24}\b(?:but|with|in|at|without)\b/.test(t)
    || new RegExp(`\\b(?:add|remove|drop|take|lose|cut|swap|change|replace|bring back|no)\\b[^.]{0,40}\\b${PART_NAMES}\\b`).test(t)
    || /\b(?:different|new|better|simpler) (?:melody|tune|hook|lead|chords|drums|bassline)\b/.test(t)
    || /\b(?:slower|faster|darker|sadder|happier|brighter|harder|softer|longer|shorter|heavier|calmer)\b/.test(t);
}

/** "swap the piano for strings": the part the first one plays, and what takes over. */
function swapIn(t, played) {
  const m = t.match(/\b(?:swap|replace|change|switch|trade)\s+(?:out\s+)?(?:the |that )?([a-z0-9 -]+?)\s+(?:for|with|to|into)\s+(?:a |an |the |some )?([a-z0-9 -]+?)(?=[.,]|\s(?:and|but|please)\s|\s*$)/);
  if (!m) return {};
  const sound = (x) => INSTRUMENTS.find(([re]) => re.test(x))?.[1];
  const kit = (x) => KITS.find(([re]) => re.test(x))?.[1];
  const from = sound(m[1]);
  const word = m[1].trim().split(" ").pop().replace(/s$/, "");
  const part = Object.keys(played).find((p) => played[p] === from) || Object.keys(played).find((p) => played[p].includes(word))
    || PARTS.find((p) => new RegExp(`\\b${PART_WORDS[p]}\\b`).test(m[1]));
  const to = part === "drums" ? kit(m[2]) : sound(m[2]);
  return part && to ? { [part]: to } : {};
}

/** The last song's brief with what this message changes, everything else as it was. */
export function changeBrief(last, input) {
  const next = readSongBrief(input);
  const t = clean(input.request);
  const back = PARTS.filter((p) => new RegExp(`\\b(?:add|bring back|put back|with)\\s+(?:the\\s+|some\\s+)?(?:${PART_WORDS[p]})`).test(t));
  const bars = next.bars || (next.seconds ? null : Math.round(last.bars * (/\b(?:longer|extend\w*)\b/.test(t) ? 1.5 : /\bshorter\b/.test(t) ? 0.6 : 1) / 4) * 4);
  const heard = next.moods.length > 0;
  const swapped = swapIn(t, last.played || {});
  if (Object.keys(swapped).length) next.sounds = swapped;
  return {
    ...next,
    styled: next.styled || last.styled,
    groove: next.styled ? next.groove : last.groove,
    genre: next.styled ? next.genre : last.genre,
    moods: heard ? next.moods : last.moods,
    bpm: next.bpmSaid ? next.bpm : next.styled && next.groove !== last.groove ? null : Math.round(last.bpm * (1 + next.pace * 0.15)),
    bpmSaid: true, pace: next.styled ? next.pace : 0,
    key: next.keySaid ? next.key : last.key,
    mode: next.modeSaid || last.mode,
    bars, seconds: next.seconds,
    sounds: { ...last.sounds, ...next.sounds },
    banned: uniq([...last.banned, ...next.banned]).filter((id) => !Object.values(next.sounds).includes(id)),
    without: uniq([...last.without, ...next.without]).filter((p) => !back.includes(p) && !next.sounds[p]),
    tune: { ...last.tune, ...Object.fromEntries(Object.entries(next.tune).filter(([, v]) => v)) },
    tuneSeed: (last.tuneSeed || 0) + (/\b(?:different|new|another|change|redo|rewrite|better)\b[^.]{0,12}\b(?:melody|tune|lead|hook)\b/.test(t) ? 1 : 0),
  };
}
