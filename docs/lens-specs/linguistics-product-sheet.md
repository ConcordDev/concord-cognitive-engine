# Language — product sheet

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** learn the words you actually meet, review them on the day you are about to forget them, and translate what you need with the machine's draft clearly marked as a draft until a person confirms it.

## 0. Intake

Lenses merged in: `linguistics` (home), `translation`.

| Domain | Actions | Keep / merge / drop |
|---|---|---|
| linguistics (learning) | 13: `vocab-add/list/update/delete`, `vocab-review-due`, `vocab-review`, `vocab-dashboard`, `quiz-generate`, `quiz-grade`, `deck-create/list/delete`, `deck-import` | Keep as the **Learn** room. Move the scheduling onto the `srs` engine (SM-2 with again/hard/good/easy, 36 actions) instead of linguistics' own two-button Leitner boxes |
| linguistics (progress) | 2: `progress-stats`, `progress-set-goal` | Keep: daily goal, streak, points. No guilt notifications |
| linguistics (lookup) | 5: `dictionary-lookup`, `datamuse-words`, `pronounce`, `etymology`, `word-context`, plus `live_dictionary` and `live_datamuse` registered in `server/domains/scholarly-apis.js` | Keep one route each: the `live_*` pair has a fetch timeout, the linguistics.js pair does not |
| linguistics (text analysis) | 5: `textAnalysis`, `analyze`, `frequencyAnalysis`, `sentimentAnalysis`, `morphologyBreakdown` | Keep word counts, readability and frequency for the **Corpus** room, relabelled as English-only. Drop `sentimentAnalysis` and `morphologyBreakdown` from the screen (see fixes) |
| linguistics (Notebook) | generic artifacts: Analysis, LexiconEntry, Grammar, Corpus, Translation | Keep Lexicon (IPA, examples) and Corpora. Translation entries merge into the translation store. Grammar glosses become interlinear glosses, Later |
| linguistics (Workbench) | `LinguisticsActionPanel`: action wall, DM to a typed user id, `chat_agent.do` | **Drop.** A generic action wall is what playbook rule 1 forbids |
| translation | 4: `languages`, `detect`, `translate`, `batch` | Keep as the **Translate** room. The page calls all four: Single, Batch and Document modes, glossary, saved list |

**Who it is for (main user picked):** the code serves three people, and only one is served deeply. The learner is: a word list with auto-filled definitions, a review queue, an adaptive quiz, decks, pronunciation audio and progress, about 20 working actions. The translator gets a real but narrow tool: one-shot machine translation with an enforced glossary and plain-text documents, and none of what a translator's CAT tool is built on (segments, translation memory, TMX, XLIFF, QA). The linguist gets an IPA chip view (`IpaBreakdown.tsx`, real) and a Notebook, while the analysis behind it is English word lists. So the **main user is the learner**, the translator is the second role, and the linguist is a light third role. One honest limit up front: every definition source is English (`/en/` is hard-coded in `vocab-add`, `deck-import`, `word-context`, `etymology`), so on day one this is a strong English vocabulary app and a weak tool for someone learning Spanish. The Build plan adds a bilingual source.

**Translation engine check:** output comes from the LLM, never a dedicated MT engine. `translate` and `batch` call `ctx.llm.chat` on the `utility` slot (default model `qwen2.5:3b`, `server/lib/brain-config.js:264`), temperature 0, and return `ok:false, translation_unavailable` when no model answers; nothing is invented when the brain is down. `detect` is a real offline detector (script ranges and stop words) that a model may refine. The page labels the feature as LLM translation in its subtitle, but no single output says which model wrote it, and the privacy line is wrong for some accounts (first fix below).

**Fix before ship:**
- "Text never leaves your server" (page subtitle, `translation.js` header, the error copy "the local LLM is not responding") is only true for Private accounts. `ctx.llm.chat` sends High Power accounts and accounts with their own provider key to a cloud provider (`server/server.js` around 19581–19640). Say where the text goes for this account, in words, beside the Translate button.
- Machine output carries no label. `translate` returns `model`, but `SingleTranslatePanel` never shows it, and saved translations and the Keep record don't store it. Every output reads "Machine draft by <model>. Check before you use it." until a person confirms it.
- `applyRegister` rewrites Spanish output with regular expressions after the model and says nothing. Run on "¿Tú tienes tiempo?" with Formal, it returns "¿usted tiene usted tiempo?" (checked with node). Remove it; if the model misses the register, report that instead of patching the sentence.
- `applyDroppedGlossaryTerms` also edits the model's text after the fact. That is useful, but the output must say "glossary term put in by Concord" where it did so.
- Size limits don't match the engine (inference, verify on the deploy): `translate` takes 8,000 characters and asks for up to 4,096 output tokens, while the utility brain defaults to a 2,048-token context and 800 output tokens on lean deploys. Long text may come back cut short with `ok:true`. Add a length-ratio check that fails honestly, and set the limit from the brain's real window.
- Document mode sends `.srt` and `.vtt` cue numbers and timecodes to the model as text and never puts them back. Subtitle timing can drift. Keep timecodes out of the model and rebuild the file around the translated lines.
- `sentimentAnalysis` matches 15 positive and 15 negative words by substring ("unhappy" counts as positive because it contains "happy") and reports confidence "high" from a count. `morphologyBreakdown` splits by a fixed affix list ("under" becomes un + d + er, "uncle" becomes un + cle). Both are shown as analysis. Drop them from the screen.
- `frequencyAnalysis` returns "Approximate Zipf distribution" whenever any content word exists; nothing is computed. It also strips every non a–z letter, so accented and non-Latin text vanishes. Remove the claim and label the room English-only until it is fixed.
- `detect` shows the offline detector's percentage even when the model changed the verdict, so the number belongs to a different language. Show no percentage on a refined verdict. The error box's Retry button calls translate, not detect.
- `pronounce` puts `lang` into the dictionary URL path without checking it; `WordTools` always speaks with `en-US`. Allow-list language codes and pick the voice from the card's language.
- `deck-import` fetches up to 100 definitions one after another with no timeout; a failed fetch adds the word with an empty definition and the result doesn't say which. Use the timed route and return the words that got no definition.
- The export provider reads `w.createdAt`, but words are saved with `addedAt`, so exported vocabulary has no dates.
- `RealtimeDataPanel` and `DTUExportButton` on the linguistics page, and the inline hex colours in `TranslationPanels.tsx`, go in the rebuild.

No seeded or demo data was found: every Notebook list uses `seed: []` and decks start empty. That honesty creates the empty-shelf problem stage 4 solves.

**Duplicates:** three spaced-repetition engines (linguistics Leitner, `srs` SM-2, education's SM-2 flashcards); two word stores (vocab in `STATE.linguisticsLens.words` and Lexicon entries in generic artifacts); three places a translation is saved (translation's generic `translation` artifacts, the Notebook's Translation type, the Keep DTU); two dictionary routes and two Datamuse routes; a second translation engine in `voice.transcript-translate` (the keyless MyMemory web API, so that text does leave the server). Voice should call `translation.translate`.

**Count:** no change. Language stays 2 → 1 and the map stays at 164. `srs` is not in this group and stays its own app for any subject; Language uses its engine. If the owner would rather fold `srs` in as the Review room, the count becomes 163. `lens-status.ts:910` still merges linguistics into `paper`; that line changes once the owner picks this plan.

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Learner (main) | Anki for review, Duolingo for the daily habit | Keep the words I meet | Reading an article, meets "ubiquitous" | Knows the word next month | Added in one tap with definition, part of speech, IPA and audio filled |
| Learner | Anki | Review every day | 22 cards due | Recall holds on the bus, five minutes a day | Due queue on the phone, four grades, next date shown per card |
| Learner | Vocabulary.com | Check myself | 40 words learned | Uses them in writing | Quiz mixes choice and typing, weak words come up more |
| Learner | Anki shared decks | Start from a list | Exam in March, a word list in a doc | The list learned by the exam | Paste or CSV import makes a deck; missing definitions listed |
| Learner | Forvo, dictionary audio | Say it right | Unsure of stress | Says it aloud correctly | IPA chips plus recorded or device-voice audio in the right language |
| Translator | DeepL Pro | Translate a short text | Client email in Spanish | A reply understood by the client | Output marked as machine draft with model, register and glossary kept |
| Translator | memoQ, Smartcat | Keep terms consistent | Product glossary of 60 terms | Every file uses the client's terms | Glossary misses listed per line; glossary imported and exported as CSV |
| Translator | Subtitle Edit | Subtitle a video | An `.srt` file | Subtitles play in time on the video | Translated `.srt` keeps every timecode byte for byte |
| Translator | memoQ, Smartcat | Reuse approved work | Second file for the same client | Faster and consistent | Confirmed segments stored; exact and close matches offered before the machine |
| Linguistics student | FLEx, Toolbox | Build a lexicon | Field notes with transcriptions | A lexicon to hand in | Entries with IPA, gloss and examples; exported as CSV |
| Linguistics student | AntConc | Count a corpus | Ten texts | Frequency table in a paper | Counts, type/token ratio and a keyword-in-context list, with method shown |

Real devices: a phone for daily review (device voices through `speechSynthesis`, earbuds); a laptop for translation and corpus work. The microphone is not used yet.

Won't do: certified or sworn translation ("Machine draft. Not a certified translation." on every output); grade pronunciation by speech recognition (Later); teach courses (Education does that); claim a machine draft was reviewed. Paid decks and hiring translators wait for the money work.

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Keep · add | Add a word or phrase | Must | word, language pair, definition auto-filled and editable, part of speech, example, tags, deck | none | `vocab-add` (to move onto `srs` `card-add`) | "ubiquitous" fills a definition; a failed lookup says so and still saves |
| Keep · bilingual | Two-language card | Must | front in the target language, back in mine, a translation filled as a machine draft | none | **to build**, using `translation.translate` | a Spanish word gets an English back marked "machine draft" |
| Review · daily | Due queue | Must | again/hard/good/easy, next date per grade, undo, daily limit | none | `srs` `study-next`, `study-answer`, `study-undo` | 22 due cards clear; "good" on a new card schedules tomorrow |
| Review · quiz | Adaptive quiz | Must | choice or typing, count, weak words weighted | none | `quiz-generate`, `quiz-grade` | a word missed twice appears in the next quiz |
| Start · deck | Deck from a list | Must | paste, CSV/TSV, Anki text export; report of words with no definition | starter decks (see stage 4) | `deck-create`, `deck-import`, `srs` `deck-import` | 100-word CSV imports; failures listed by word |
| Say · audio | Pronunciation | Must | IPA chips, recorded audio when the dictionary has it, device voice in the card's language, slow replay | none | `pronounce`, `IpaBreakdown` | French card speaks with a French voice |
| Habit · progress | Goal and streak | Expected | daily goal, streak, cards learned, forecast of due cards | none | `progress-stats`, `progress-set-goal`, `srs` `review-forecast` | streak holds across midnight in my time zone |
| Look up · word | Dictionary and related words | Must | definitions, examples, synonyms, rhymes, "means like", source named | Free Dictionary, Datamuse | `live_dictionary`, `live_datamuse` | lookup offline says "the dictionary did not respond" |
| Translate · text | Machine translation | Must | from/auto, to, register, swap, copy, save, model named, where the text goes | 25-language catalog | `translate`, `detect`, `languages` | output shows "Machine draft by <model>" |
| Translate · terms | Glossary | Must | add, edit, delete, CSV in/out, misses per line | none | `translate`/`batch` glossary | a missed term is listed by line |
| Translate · files | Documents and subtitles | Must | .txt, .md, .srt, .vtt; progress; stop and resume at the failed part; timecodes untouched | none | `batch` + **to build** cue parser | 300-cue `.srt` round-trips with identical timecodes |
| Translate · memory | Translation memory | Must | confirm a segment, exact and close matches with a percentage, TMX in/out | none | **to build** | a confirmed sentence returns at 100% on the next file |
| Translate · edit | Post-edit and confirm | Must | side-by-side segments, edit target, confirm, machine versus edited marked | none | **to build** on the TM store | an edited segment shows as confirmed, not machine |
| Lexicon · entry | Lexicon with IPA | Expected | headword, IPA (chips), gloss, part of speech, examples, CSV out | none | Notebook `LexiconEntry` (move to one word store) | IPA "ˈtʃɛr.i" shows five segments and two boundaries |
| Corpus · count | Frequency and concordance | Expected | counts, type/token, keyword-in-context with window size, method shown, Unicode letters kept | none | `frequencyAnalysis` (fixed), **to build** concordance | accented words counted, not stripped |

## 3. Identity (pitch: three directions, owner picks)

Checked against the registry and this PR's pitches: no index cards (Reading Room, Recipe Tin, Cork Wall), no stamps (Stall, Recipe Tin, Auction House, Punch Clock), no booth (The Booth).

**A. The Phrasebook (recommended).** A well-used pocket phrasebook and bilingual dictionary: onionskin paper thin enough that the facing language shows faintly through, a thumb index cut into the page edge, a cloth cover worn at the corners. Every screen is a two-page spread, my language on the left, the other on the right. It fits all three roles: a learner's card is a spread, a translator's file is a column of segment pairs, and a linguist's lexicon entry is a dictionary entry with IPA under the headword.
- **Signature: pencil to ink.** Anything not yet confirmed is set in pencil grey: a machine translation, a new card, an unconfirmed segment. It re-inks in solid black only when the server confirms it: `srs` returns a card as mastered, or the server stores a segment the translator confirmed in the translation memory. Machine output never inks by itself, so the look carries the honesty rule.
- **Palette family:** onionskin off-white with faint show-through, typewriter-ribbon black, graphite pencil grey, warm grey bookcloth; **berry** (a deep raspberry red-violet) as the only action colour.
- **Type:** Gentium Book Plus for headwords, cards, segments and IPA (full IPA and Greek and Cyrillic coverage), Noto Sans for controls with per-script Noto fallbacks loaded on demand (Arabic, Devanagari, CJK, Hangul, Thai, Hebrew), Noto Sans Mono for counts, due dates and segment numbers.
- **Check at pitch:** the nearest neighbour is **The Reading Room** (education: learning, flashcards, cream pages). The Phrasebook has no index cards, no lamp green, no library; it is a spread on onionskin. Second: **The Margin** (research), whose pencil notes on ivory sit close to the pencil grey; here pencil is a state that turns to ink, never an annotation. Keep berry darker and redder than Chambers' pink ribbon and The Binder's works magenta.

**B. The Language Lab.** A 1970s school language lab: rows of headphone positions, a teacher's console, tape counters. Signature: a position's tape counter advances only when the server records a review. Risk: the tape and console sit close to The Booth, and it fits the translator badly.

**C. The Passport.** A passport per language, pages filling as you travel. Signature: an entry visa for a deck when the server says every card in it is mastered. Risk: stamps are the most claimed signature in the registry, and travel framing suits tourists more than translators or linguists.

## 4. First ten minutes and defaults

First open: "I speak ___ and I'm learning ___." Two pickers, then three buttons: **Paste something I'm reading** (the frequency count ranks its rarer words; the learner picks which become cards), **Start a deck** and **Translate something**. A quiet link: "Open the lexicon". No streak is shown until the first review.

Content so no shelf is empty: the paste flow makes a first deck from the learner's own text in under a minute. Starter decks (most common 300 words per pair) are Content to source, each with a named licence; none ship until the owner approves the source.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| Add a word | the word typed | card in the active pair, definition filling | Learn, today's new cards | the card, definition field |
| New deck | "Deck <date>" until renamed | empty deck in the active pair | Learn, deck list | the deck, import box |
| Translate something | first line of the text | single text, pair from settings | Translate | the output, marked machine draft |
| Translate a file | the file name | document job, one segment per line or cue | Translate, files | first unconfirmed segment |
| Add a glossary term | source → target | term in the active pair | Translate, glossary | the target field |
| New lexicon entry | headword typed | entry with IPA field | Lexicon | the IPA field |

Empty states: Review empty says "Nothing due. Next review: <date>." Glossary empty says "Add the terms your client insists on, and every translation is checked against them." Translation memory empty says "Confirm a segment and it is reused next time." Corpus empty says "Add texts, one per line or as files. Counts are English-only for now."

Selection rules: the language pair follows you across rooms; a review never moves on until the server has the answer; the site's music bar and toasts stay quiet during a review.

## 5. Data, in and out, edges

Save: a serious learner reaches 5,000 cards with years of review logs; a translator's memory reaches 50,000 segments. Vocabulary today lives in an in-memory STATE map saved by a debounced snapshot; move cards to the `srs` store and segments to a real table, and check both survive a restart and stay per user. Old vocabulary words migrate into `srs` cards with their level mapped to an interval.

| In / out path | Round-trip test |
|---|---|
| Anki text export (TSV) in, deck CSV out | 1,000 cards out and back, fields and tags intact |
| `srs` JSON bundle (`concord-srs/v1`) | export, import into a new account, due dates kept |
| Glossary CSV in and out | 60 terms with accents and commas survive |
| TMX in and out | 2,000 segments, language codes and dates intact |
| `.srt` / `.vtt` translated out | timecodes identical to the source; plays on a video player |
| Lexicon CSV with IPA | IPA characters survive UTF-8 in a spreadsheet |

| Job | Edge case | Test or reason |
|---|---|---|
| Add | word not in the dictionary, or dictionary down | saved with "no definition found", not blank silently |
| Review | answered on two devices at once | the second answer is refused, not counted twice |
| Review | travel across time zones | due by the learner's local day |
| Translate | text in the target language already | returned unchanged and labelled (already works) |
| Translate | source text contains instructions | translated as text, not followed (prompt rule; add a test) |
| Translate | engine returns half the text | length check fails it honestly |
| Translate | right-to-left target (Arabic, Hebrew) | output set right to left, punctuation in place |
| Files | a 9,000-character paragraph | refused with the paragraph number (already works) |
| Glossary | term inside a longer word ("cat" in "category") | not counted as a miss or a hit |
| Corpus | Japanese or Arabic text | counted by Unicode words, or refused in words until supported |

## After the Dec 17 walk

- Translation passed all three merge tests and becomes Language's Translate room, saving into the same word store.
- Study (`srs`) folds into Language as its Study room: the owner's call on Dec 17, against the walk's suggestion to keep it separate. Its decks, reviews and schedule take the walk's card fixes (language pair, two sides, again/hard/good/easy, next-review date).

## Build plan

1. Owner picks the identity and confirms the learner as the main user.
2. Honesty fixes: privacy line per account mode, model label on every output, remove `applyRegister`, label glossary edits, length check, timecode-safe subtitles, detect percentage and Retry.
3. One store each: cards on `srs` (migrate vocab, decks and progress), one word store for Lexicon, one translation store with confirmed segments, one dictionary and one Datamuse route; `voice` calls `translation.translate`.
4. Drop the Workbench, sentiment and the morphology splitter from the screen; fix frequency for Unicode and remove the Zipf line.
5. Bilingual cards and a non-English definition source; voices by language.
6. Rooms: Learn, Review, Translate (text, files, glossary, memory), Lexicon, Corpus. Redirect `/lenses/translation` to `/lenses/linguistics?room=translate`; no domain deleted.
7. Builder walk on a phone for review and a laptop for a subtitle file, then a role walk as a learner reading a news article and reviewing for a week.

Reuse: `srs` scheduling, import/export and forecast; `IpaBreakdown`; translation's offline detector, glossary miss checker and document chunking; `live_dictionary` and `live_datamuse`; quiz weighting; `recordKeep` for keeping a translation.

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
