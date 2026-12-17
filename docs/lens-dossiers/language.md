# Language dossier

**Readiness tier: Not ready.** The learner, who the plan says Language is for, can't do their main job: there is no way to say which language you're learning, cards are one-sided English dictionary entries (a Spanish word gets "(no definition)"), review has two buttons and no schedule you can see, and the word tools state wrong analysis as fact ("uncle" = un- + cle; "cansado" = one morpheme, base form). Translation itself works well, but it lives in a separate app whose saves never reach Linguistics, and its header promises "Text never leaves your server", which the plan says is false for some accounts.
**To reach Developing:** a language pair on every word and deck, two-sided cards with again / hard / good / easy and a visible next-review date, deck import that splits "word - meaning" and lists what failed, honest wording (no wrong morphology or sentiment shown as fact, a true privacy line, a model label on translations), Learn as the first room, and Translation folded in as a room that saves into the same word store. Then a second walk.

Walked 2026-12-17 on concord-os.org as the Conclaude account, desktop 1440 px and phone width (500 px, the narrowest the test browser allows; the checklist asks for 390 px, so re-check there). Browser time zone was UTC. Plan tested against: `docs/lens-specs/linguistics-product-sheet.md` on PR 3288 (Language = Linguistics home + Translation folded in; SRS an optional owner-pick fold). The site chrome that covers buttons (footer, install banner, music bar, help bubble) is fixed in unmerged PR 3286; it shows in this walk (the "Open a text" button couldn't be pressed under the music bar) but isn't counted below.

People walked:
1. **Lena, an adult learning Spanish with daily practice**: add today's new words, review what's due, take a short quiz, see progress.
2. **Marco, a traveller translating signs and phrases**: translate a Spanish sign into English, ask a formal question in Spanish, keep a phrase for later, translate a subtitle file.
3. **Ms. Ortiz, a teacher building vocabulary lists for a class**: make a Grade 7 food-words deck, paste a list of Spanish words with meanings, get it ready to hand to a class.

All test entries are made up and labelled TEST where a label field existed (list in section 9). Nothing was published, shared or sent.

## 1. Identity

Language is where you learn a language and get by in it: your own word cards in two languages that come back when they're due, a translator you can trust for signs, messages and subtitles, and a glossary and lexicon that remember the words you care about. The learner comes first, the traveller and translator second, the linguist third.

Real jobs (plan, confirmed by this walk):
- Learner: add words in the language I'm learning with their meaning in mine; review what's due every day; quiz myself; see my streak and what's coming due.
- Traveller / translator: translate a sign, menu or message both ways; keep phrases; use a glossary so names and terms come out the same; translate a document or subtitle file and download it.
- Teacher: build a list for a class, import it from a sheet, share it (later: hand it to students).
- Linguist: look words up, see pronunciation, collect a corpus and lexicon.

Recommended identity (plan, pitch A, "The Phrasebook"): onionskin paper, thumb-index tabs for rooms, berry as the one action colour, Gentium Book Plus for words, Noto Sans for interface and Noto Sans Mono for IPA and timecodes. Signature moment, "pencil to ink": a new card or translation shows in pencil until saved, then inks in; a card you've learned gets its thumb-index tab filled. Owner still picks between A Phrasebook, B Language Lab, C Passport (plan build step 1).

### Merge tests

| Folded lens | Same intent | Shared workflow | Preserved depth | Verdict |
|---|---|---|---|---|
| **Translation** into Language | Pass. Learners and travellers both open it to understand or say something in another language. | Pass in principle, fails today: translations, glossary and saved phrases live in a separate store (`translation.js`), so a translated phrase can't become a card and Linguistics' Translations tab showed 0 after my translations. | Pass if built as the plan's Translate room: single, batch, document (.srt round-trip works), glossary (works and persists), register (works for Spanish), Keep as DTU. Nothing here should be dropped. | **Fold**, as the Translate room, with one store shared with Lexicon and cards. |
| **SRS (Study)** into Language | Partly. Study reviews notes, chat takeaways and findings from all over Concord, not only words. | Pass for the engine (due queue, grades), fail for the page: Study sits under "Board workspace navigation" and didn't see the 1 vocabulary card due in Linguistics. | Would lose depth if folded: Study's general review of any saved item belongs to everyone, not only learners. | **Don't fold the Study page.** Use its SM-2 engine (`server/domains/srs.js`) as the one review engine for Language cards, and let Study show "Language cards due" as one source. Owner's call. |

Where each capability lives in Language's navigation (plan's rooms): **Learn** (today's due cards, add word, quiz, progress), **Review** (the due queue), **Translate** (single, batch, document, glossary, translation memory), **Lexicon** (your words, decks, dictionary lookup, IPA, audio), **Corpus** (texts, analyses, grammars; the linguist's tools). Workbench, Analyses-as-home and the three separate lookup boxes go away.

## 2. What "full product" means (build stages)

From the plan's jobs and parity Musts, in the order a user meets them:

1. **First run:** "What are you learning?" asks for your language and the language you know (default from the browser). Opens on Learn with three offers: Add your first words, Import a list, Translate something. One starter deck of 20 common words in the chosen pair, marked as a starter.
2. **Add and learn:** a card has front (target language), back (your language), part of speech, example, audio in the right voice, and notes. Definitions come from a bilingual source for the pair, or the user types them; a missing meaning says so on the card.
3. **Review:** due queue with again / hard / good / easy, the next due date shown after each grade, a session summary (reviewed, correct, next due), streak. One engine (SM-2 from `srs.js`).
4. **Quiz:** both directions, typed answers with accent-insensitive and case-insensitive matching that says "accent: cansádo → cansado", multiple choice and listening.
5. **Decks and import:** decks open, review by deck, rename, export; import a pasted list or CSV with "word - meaning", "word, meaning" or tab, with a report of what was added, skipped and missing a meaning; export CSV and Anki.
6. **Translate:** single, batch, document (.txt, .md, .srt, .vtt, .csv) with timecodes untouched; glossary CSV in and out; translation memory and TMX export; register; detect; model label and "machine translation, check before you rely on it" on output; save a phrase to a deck in one tap.
7. **Lexicon and lookup:** one lookup box, dictionary for the chosen language (not only English), IPA, audio, examples, related words.
8. **Corpus (linguist):** texts, frequency with real tokenisation for the language, concordance; nothing presented as analysis that isn't.
9. **Teacher (later stage):** share a deck as a copy to another account; class list.

## 3. Walk findings

### Top 3 blockers

1. **There is no language.** Nowhere in Linguistics can you say what you're learning. Words and decks have no language field, and every lookup goes to the English dictionary (`FREE_DICTIONARY/en/` hard-coded in `vocab-add`, `server/domains/linguistics.js:236`, and `deck-import`, line 685). Lena's Spanish word "madrugada" saved with no meaning and reviewed as "(no definition)"; Word Tools said "word not found: cansado" twice. The teacher's pasted list "manzana - apple" saved "manzana - apple" as one headword with no meaning, and only the stray line "apple" got an English definition. A Spanish learner gets nothing back from the app.
2. **Review isn't real spaced repetition, and the learner can't see it.** The vocabulary builder uses a two-button Leitner box ("Didn't know" / "Knew it", `VocabularyBuilder.tsx:141`, `vocab-review` line 328), shows no next-review date and no session summary, and is the 9th of 10 tabs (Analyses, a linguist's notebook, opens first). A quiz of 8 questions gave 1 because words without a meaning are dropped silently. A deck can't be opened, reviewed or exported. Meanwhile a real SM-2 engine sits in `srs.js` and a third in `QuizEngine.tsx`.
3. **Analysis and privacy wording states things that aren't true.** Word Tools shows "uncle: un- + cle · 2 morphemes" and "cansado: 1 morpheme · inferred class: base-form" (fixed English affix list, `morphologyBreakdown`, line 76-84); Quick Analysis gives a Flesch-Kincaid grade for a Spanish sentence and "no strongly-marked affixes" for "unhappy"; Translation's header and banner say "Text never leaves your server", which the plan says is false for High Power and own-key accounts (`server/server.js` ~19581-19640), and no translation shows which model made it. Users act on these as facts.

### Every issue

| # | Where | What happened | Acceptance check |
|---|---|---|---|
| 1 | Linguistics, anywhere | No language or language pair on words, decks or the app. | First run asks target and native language; every word and deck stores `lang` and `glossLang`; test: a Spanish deck's words show "es → en". |
| 2 | Learning > Add word, Word Tools, deck import | English-only dictionary (`/en/` hard-coded, lines 236, 685; WordTools en-US voice). "madrugada", "cansado" find nothing. | Lookup uses the word's language (Wiktionary or a bilingual source for the pair, or the model with a "machine meaning, check it" label); test: "cansado" (es→en) returns "tired". |
| 3 | Learning > Add word | Message "Added — no dictionary entry found, edit to add a definition." stays while typing the next word. | Message clears when the word field changes. |
| 4 | Learning > word list | Row doesn't show part of speech (card back does). | Row shows word, meaning and part of speech. |
| 5 | Learning > Review | Reveal shows "(no definition)" for a word saved without meaning; no prompt to fill it in. | A card with no back shows "Add the meaning" inline, and isn't served until it has one (or is marked as recall-only). |
| 6 | Learning > Review | Two grades only; no next-review date; no summary; Due/Learning counts update only after leaving. | Again / Hard / Good / Easy on SM-2; each grade shows "next: in 3 days"; end shows reviewed, correct, next due; test on the engine's intervals. |
| 7 | Learning > Quiz | Asked for 8 questions, got 1; words without meaning silently excluded. | Quiz says "Only 1 of your words has a meaning; add meanings to quiz the rest" and offers recall mode. |
| 8 | Learning > Quiz | "Cansado" typed with a capital accepted (good); no accent rule shown. | Case-insensitive, accent-tolerant matching that tells you the accent you missed; test pairs for á/a, ñ/n. |
| 9 | Learning > Quiz | Page jumped on Finish; progress panel updated only after Finish. | Progress updates per answer; no scroll jump; test with a 3-question quiz. |
| 10 | Learning > Decks > Import | "manzana - apple" saved as headword "manzana - apple"; report says "Added 5 word(s), 0 skipped" with no word on missing meanings. | Import splits on " - ", ",", tab or "=" into word and meaning; report lists added, skipped (duplicates) and missing-meaning rows by name; test with a 5-line paste. |
| 11 | Learning > Decks | Deck title does nothing; deck can't be opened, reviewed, renamed, exported; its words dump into the main list. | Deck opens to its word list; Review this deck; Export CSV / Anki; rename and delete. |
| 12 | Learning > Decks | Deck "0/5 mastered" while words have no meanings. | Mastery counts only cards with both sides. |
| 13 | Word Tools | "uncle" → un- + cle, 2 morphemes; "cansado" → 1 morpheme, base form; shown as fact (`morphologyBreakdown` line 76-84). | Remove the affix guess (plan step 3) or replace with a language-aware source and label it; test "uncle" shows no un- split. |
| 14 | Word Tools | Two identical toasts "word not found: cansado". | One message, in the panel, saying which language was searched. |
| 15 | Word Tools | Pronunciation and audio always English (en-US). | Voice picked by the word's language; test: es word uses an es voice or says none is available. |
| 16 | Analyze > Quick Analysis | Flesch-Kincaid grade computed on Spanish text; "no strongly-marked affixes" for "unhappy". | Readability only for English, labelled "English readability"; affix line removed; sentiment and morphology removed per plan step 3. |
| 17 | Analyze / frequency action | "Approximate Zipf distribution" printed whenever there are content words (line 94); tokens stripped to a-z. | Remove the Zipf claim or compute a fit and show it; tokeniser keeps accented letters; test "corazón" counts as one word. |
| 18 | Lookup | Three lookup boxes on one screen (Datamuse, Dictionary, Word Lookup). | One lookup with tabs for meaning, related words, pronunciation. |
| 19 | Lookup > Dictionary | "syntax" first showed "No definitions for that word." then loaded the entry (FIX-linguistics-008 partly fixed). | Shows "Looking up…" until the answer arrives; never a false "not found". |
| 20 | Linguistics home | Opens on Analyses (linguist's notebook) with five zero counters; Learning is the 9th tab, off-screen at 500 px and Workbench cut off at 1440 px. | Opens on Learn; rooms are Learn, Review, Translate, Lexicon, Corpus; all fit at 390 px. |
| 21 | Linguistics view switch | Clicking a tab marks it active but shows the old view for about 1.5 s; Learning body blank in between. | New view renders on the same frame, or a skeleton for that view; test with a tab-switch timing check. |
| 22 | Linguistics header | Status reads "CONNECTING" then "Offline" while everything works. | Indicator reflects the real connection, or is removed. |
| 23 | Linguistics header | Data tier "Real. Real but static / open-access dataset." on the user's own words. | Badge reads Workspace (like Calendar's fix); manifest `dataTier` updated. |
| 24 | Linguistics vs Translation | Lexicon 0 and Translations 0 in Linguistics after 7 vocab words and 4 translations: three word stores and three translation stores. | One word store and one translation store (plan step 3); a saved translation appears in Lexicon and can become a card. |
| 25 | Translation header | "Text never leaves your server" in subtitle and banner; false for some accounts per the plan. | Wording comes from the actual route ("Translated on this server's model" / "Sent to your provider, Kimi"); test both branches. |
| 26 | Translation output | No model label or "machine translation" note on any output. | Output shows the model name and a short "check before relying on it" line. |
| 27 | Translation, Single | "Prohibido el paso" → "Prohibited passage." Literal; on a sign it means "No entry" / "No trespassing". Shown with no alternative. | Not a blocker for the app, but a reason for issue 26; optional: sign/phrase mode with idiomatic output. |
| 28 | Translation > Detect | "Detected: Spanish (56%)" for a plainly Spanish sentence, and the label stayed after I changed the source to English and the text to English. | Confidence is calibrated or hidden; label clears when text or source changes. |
| 29 | Translation, Single | Glossary "train station → estación ferroviaria" honoured, accents kept (FIX-translation-003 looks fixed); no sign in the output that the glossary was applied. | Output marks glossary terms; a dropped term is flagged, not silently inserted (plan: `applyDroppedGlossaryTerms`). |
| 30 | Translation, register | Formal Spanish correct here ("¿Tiene tiempo? ¿Puede ayudarme?"). The regex in `applyRegister` (`translation.js:177-203`) would still turn "tú tienes" into "usted tiene usted" when the model answers informally. | Remove the regex rewrite; ask the model for the register and check; test "¿Tú tienes tiempo?" formal → "¿Tiene usted tiempo?". |
| 31 | Translation > Document | .srt round-trip worked, timecodes kept, glossary applied. No "From" language in document mode; no side-by-side source; downloaded name not shown. | From selector in all modes; source and result side by side; download named `<name>.es.srt`. |
| 32 | Translation | Second floating "Translate" button at bottom right duplicates the main one (and sits under the music bar). | One Translate button. |
| 33 | Translation | Mode, register and glossary persist across reloads (good); no saved-translations list on the page. | Saved translations list with search, in the Translate room. |
| 34 | Linguistics & Translation | "Research workspace navigation" bar (Research, Paper, Science…) on both. | Language shows its own rooms; no host tabs. |
| 35 | SRS / Study | Under "Board workspace navigation"; badge "Live. Real, polled live from an external source."; 0 due while Linguistics had 1 due. | If not folded: Study lists "Language cards due" from the shared engine; badge reads Workspace. |
| 36 | Phone 500 px | Translation stacks well; Linguistics tab row scrolls, Learning off-screen; "Open a text" button overlaps the help bubble (chrome). | Re-check at 390 px after the rooms change; nothing under the bottom bar. |

## 4. Visual direction

**One line:** a well-used phrasebook: onionskin paper, ink words in a book face with IPA in mono, thumb-index tabs for the rooms, one berry colour for the action, and cards that ink in when saved.

- **Layout.** Top: Language title, the pair chip ("Spanish → English", tap to change), and the thumb-index rooms as tabs on the right edge on desktop (Learn, Review, Translate, Lexicon, Corpus), a bottom segmented bar on phone. Learn: today's due count as a large number, Start review button, Add word field, then recent words. Review: one card centred, max 560 px wide, grades in a row under it. Translate: two equal panes (source, result) with the pair and register above, glossary as a side drawer. Max content width 1200 px.
- **Type.** Target-language words Gentium Book Plus 600 (card front 40/48, list 20/28); interface Noto Sans 15/22 (phone 16/24); IPA and timecodes Noto Sans Mono 14 with tabular figures. All three cover Latin, Greek, Cyrillic; add Noto Sans CJK / Arabic / Devanagari for those pairs.
- **Colour.** Light: onionskin `#F6F3EA`, card `#FFFDF7`, ink `#22201C`, secondary `#6B655A`, rules `#DDD6C6`, berry `#A1355B` for the one primary action and focus, success moss `#4F7A4A`, "again" brick `#A9443A`. Dark: paper `#141312`, card `#1D1B19`, raised `#26231F`, ink `#EEE9DE`, secondary `#ACA493`, rules `#37332C`, berry `#D66A8F`. AA contrast at minimum; the grade buttons are never colour-only (each has its word).
- **Motion.** Card flip 180 ms; pencil-to-ink on save 200 ms; grade press moves the card off 150 ms and shows "next: in 3 days" for 1 s. Reduced motion: state change only.
- **Phone width (390 px).** Rooms in a bottom bar of five; Review card full width with grades as four 48 px buttons; Translate panes stack, result under source, with swap between; no floating buttons over content.
- **Data viz.** Progress as a 12-week calendar strip of review days (filled squares) and a due forecast bar chart for the next 14 days; mastery as a stacked bar by deck (new, learning, known).
- **Visual-help repos.** I didn't open them for this pass; going by what each is for: MengTo/Skills and struqapp/struq-design fit Language (type scale, card layout, empty states, segmented controls). sickn33/agentic-awesome-skills may help with the build workflow. The 3D repos (Moh4696/open-3d-skills, cloudai-x/threejs-skills) aren't needed; the card flip and ink-in are plain CSS.

## 5. Code map

Front end (`concord-frontend/`):
- `app/lenses/linguistics/page.tsx` (209): VIEWS Analyses, Lexicon, Grammars, Corpora, Translations, Dashboard, analyze, lookup, learning, workbench; default 'Analyses'; "Open a text" FAB fixed bottom-8 right-8; RealtimeDataPanel, DTUExportButton, LiveIndicator.
- `app/lenses/translation/page.tsx` (275): modes, privacy line at 11, 77, 157; second floating Translate button.
- `app/lenses/srs/page.tsx` (430): Study page.
- `components/linguistics/`: `VocabularyBuilder.tsx` (244; add 53, review-due 98, grade 106, two buttons 141), `WordDecks.tsx` (204; import 72), `QuizEngine.tsx` (254), `ProgressDashboard.tsx` (163), `WordTools.tsx` (228; morphology call 58, class label 218, en-US voice), `WordLookup.tsx` (136), `DictionaryPanel.tsx` (160), `DatamusePanel.tsx` (163), `LookupToolsPanel.tsx` (25), `AnalyzePanel.tsx` (85), `LinguisticsActionPanel.tsx` (291; Frequency "Zipf" 162, Text stats 160), `NotebookPanel.tsx` (734), `IpaBreakdown.tsx` (113, with test), `LearningPanel.tsx` (37), `WorkbenchPanel.tsx` (20), `linguistics-shared.ts` (120), `dictionary-copy.ts`.
- `components/translation/TranslationPanels.tsx` (646; inline hex colours), `translationKeep.ts` (52).
- Manifest: `lib/lenses/manifest.ts` translation line 193 (`REAL_LIVE`), srs 767, linguistics 3604 (`REAL_FREE`). `lib/lenses/lens-status.ts:910` merges linguistics into paper (conflicts with the plan; fix with the rooms PR).
- Host tabs: `components/common/HostLensNav.tsx` / `DestinationNav.tsx` (source of "Research workspace navigation").

Server:
- `server/domains/linguistics.js` (737): text analysis 40-72 (Flesch-Kincaid, affix line), `morphologyBreakdown` 76-84, frequency / Zipf 94, `vocab-add` 219 (English dictionary at 236), `vocab-review-due` 318, `vocab-review` 328 (Leitner), `deck-import` 664 (English dictionary at 685, no split of "word - meaning").
- `server/domains/translation.js` (646): `applyRegister` 177-203 (regex rewrite), `finishTranslation` 205, `applyDroppedGlossaryTerms`, `MAX_TEXT_LEN`, `MAX_BATCH`.
- `server/domains/srs.js` (1353): the SM-2 engine to keep.
- `server/domains/scholarly-apis.js` (`live_dictionary`, `live_datamuse`, a second dictionary/Datamuse route); `server/lib/brain-config.js:264` (utility model slot); `server/server.js` ~19581-19640 (where translation can leave the server).
- Tests now: front end `tests/translation-lens-states`, `translation-full-build`, `translation-009-fab-clear`, `translation-document-glossary`, `linguistics-lens-states`, `linguistics-a11y-bundle`, `linguistics-open-text-target`, `linguistics-notebook-title-hint`, `linguistics-remainder`, `components/linguistics/__tests__/LinguisticsPanels.coverage.test.tsx`; server `server/tests/linguistics-vocab-domain-parity`, `linguistics-domain-parity`, `linguistics-lens-macros`, `linguistics-build`, `translation-full-build`, `translation.test.js`.
- Specs and plans: `docs/lens-specs/linguistics.md`, `linguistics-capability-map.md`, `translation-capability-map.md`, and on PR 3288 `linguistics-product-sheet.md`; northstar images `docs/lens-northstar/127`, `128` (linguistics), `181`, `182` (translation); contracts `content/contracts/derived/linguistics.json`, `translation.json`.

## 6. Open fix tickets (audit/fix-list/fix_tickets.jsonl) and which this dossier closes

Open:
- FIX-linguistics-003 (Lighthouse a11y 87: unlabeled select, contrast, touch size): not measured; closed by step 7 (rooms) with an a11y test.
- FIX-linguistics-005 (empty create forms give no message): not re-tested; closed by step 7.
- FIX-linguistics-006 (Open a text does nothing): couldn't press it in this walk because the music bar covers it (chrome, PR 3286); code says fixed via `data-open-text-target`; re-check after 3286.
- FIX-linguistics-007 (Ctrl+Shift+J taken by ConKay): not re-tested; closed by step 7.
- FIX-linguistics-008 (Datamuse / Free Dictionary empty for "syntax"): **partly fixed**: Dictionary now finds "syntax" after a false "No definitions" flash (issue 19). Closed by step 6.
- FIX-translation-003 (glossary not honoured, accents dropped): **looks fixed** (estación ferroviaria kept); verify and close.
- FIX-translation-004 (register has no effect): **looks fixed** for Spanish formal; regex risk remains (issue 30); closed by step 2.
- FIX-translation-005 (Aw Snap crash under Lighthouse): not reproduced.
- FIX-translation-006 (empty input silent): **looks fixed** ("Enter text to translate." with buttons disabled); verify and close.
- FIX-translation-007 (dark select options white on white): not seen in this browser; re-check on Windows Chrome.
- FIX-translation-008 (input lag drops characters): not seen (typing was programmatic); re-check by hand.
- FIX-srs-001 to -005: belong to Study; -001 ("All caught up" while a card is due) relates to issue 35.

Fixed, pending verify, as seen in this walk:
- FIX-linguistics-001 (export nothing), -002 (overlay focus trap), -004 (390 tabs clipped / FAB): -004 **not fixed** at 500 px (Learning off-screen in the tab row); the others not re-tested.
- FIX-translation-001 (Keep as DTU / Save no feedback), -002 (Draft in Thread inert), -009 (390 FAB covers input): -002 now explains itself ("stays off until that private DTU reads back"); -009 the FAB didn't show at 500 px; -001 not re-tested.

New from this walk: issues 1-36 above. Suggested ticket ids FIX-language-101 to FIX-language-136, in that order.

## 7. Build order for Sonnet (smallest first, each with tests)

**How to ship this (the owner's rule, Dec 17):** one PR for the whole lens, with one commit per fix or step, each commit naming the finding it closes. Not a separate PR per step.

0. **Owner picks the identity** (A Phrasebook recommended) and whether SRS folds (recommended: share the engine, keep Study separate). No code.
1. **Honest words (small).** Translation privacy line from the real route; model label and "machine translation" note on output; Linguistics and Study badges to Workspace; clear stale "Detected" and "Added" messages; one Translate button. Tests: snapshot per branch of the privacy line; detect label clears on edit. (Issues 3, 22, 23, 25, 26, 28, 32.)
2. **Stop stating wrong analysis.** Remove `morphologyBreakdown` from Word Tools and Analyze, remove the affix line and sentiment, label readability "English only" and skip it for other languages, drop the Zipf sentence, keep accented letters in tokens, remove the `applyRegister` regex and flag dropped glossary terms instead of inserting them. Tests: "uncle", "cansado", "corazón", "unhappy", "¿Tú tienes tiempo?" formal. (Issues 13, 16, 17, 29, 30.)
3. **Language pair on words and decks.** Add `lang` and `glossLang` to words, decks and the user's profile; first-run picker; lookups use the word's language (bilingual source or model with a label); voices by language. Migration: existing words get `lang: 'en'`. Tests: es→en add returns a meaning; WordTools voice per language. (Issues 1, 2, 14, 15.)
4. **Import and decks that work.** Split "word - meaning" / comma / tab / "="; report added, skipped, missing by name; deck opens, review by deck, rename, delete, export CSV and Anki; mastery counts two-sided cards only. Tests: 5-line paste fixture; CSV and Anki export round-trip. (Issues 10, 11, 12.)
5. **One review engine.** Move Language cards onto `srs.js` SM-2 with again / hard / good / easy; show next due after each grade and a session summary; cards without a back ask for one; quiz explains exclusions and handles accents. Retire the Leitner path and `QuizEngine`'s own scheduler. Tests: interval table per grade; accent matching pairs; quiz with 1 of 8 meaningful words. (Issues 5-9.)
6. **One store each, one lookup.** One word store, one translation store (translations, glossary, memory) shared by Translate and Lexicon; "Save as card" on a translation; one lookup box with tabs; no false "not found". Remove the second dictionary/Datamuse route and MyMemory use in `voice.transcript-translate`. Tests: translation saved appears in Lexicon; lookup shows loading until answer. (Issues 18, 19, 24, 33.)
7. **Rooms.** Learn (default), Review, Translate, Lexicon, Corpus; redirect `/lenses/translation` → `/lenses/linguistics?room=translate`; drop Workbench and Analyses-as-home; remove host tabs; From selector and side-by-side in document mode; fit 390 px; fix `lens-status.ts:910`. Tests: redirect; tab row fits 390; a11y (FIX-linguistics-003). (Issues 20, 21, 31, 34, 36.)
8. **Identity pass.** Apply the chosen look: type, colours, pencil-to-ink, card flip, progress strip and due forecast. Tests: visual snapshots light and dark, reduced motion.
9. **Builder walk, then role walk** (plan step 7), then second user walk for Developing.

## 8. Finished-product checklist (from LENS_ASSEMBLY_LINE.md)

**Users**
- [ ] 2-4 roles, each with 3-6 jobs that end outside the app, approved by the owner (plan has learner, translator, linguist; owner approval pending; teacher added by this walk)
- [ ] Every job done end to end by an outside tester on a fresh account (Spanish learning, teacher import and deck use can't be done)
- [ ] Real-device checks done by the owner, or named and scheduled (phone at 390 px for Review and Translate; audio voices on iPhone and Android)

**Depth**
- [ ] Every Must in the parity sheet built to its depth spec, with a test (two-language card, four-grade due queue, import failure list, glossary CSV, translation memory / TMX missing; .srt round-trip done)
- [ ] No feature graded only as "exists" (decks, Workbench, morphology, Zipf exist but don't do the job)
- [ ] What the app won't do is said in the app, with the reason (languages the dictionary doesn't cover; machine translation limits)

**First run**
- [ ] A new account opens on a starter or a guided empty state (opens on Analyses with zero counters)
- [ ] Stock content ships for every shelf a new user can open (no starter deck)
- [ ] Every "new" action has a sensible name, type and place (Add word has no language)
- [ ] Every empty state says why it's empty and what to do next (Analyses does; Review "(no definition)" doesn't)

**In and out**
- [ ] Every import the jobs need works (deck paste mis-splits; no CSV or Anki import)
- [ ] Every way out round-trips (.srt yes; deck export, glossary CSV, TMX missing)
- [ ] Saved work from the old version still loads (needs a migration test in step 3)

**Holds up**
- [ ] Autosave survives a busy server without error noise or data loss (adds and grades saved; Translation settings persist)
- [ ] Edge list per job has tests (accents, capitals, duplicates, long text over the model's context, .vtt)
- [ ] Two accounts can't see or change each other's work (not tested; words are scoped by actor in code)

**Feels right**
- [ ] Main work surface useful at 1280 px; nothing overlaps at 1440 and 1920 px; fits 390 px (tab row overflows at 1440 and 500)
- [ ] Shortcuts work whatever has focus (view keys 1-6, a, l, w, b exist; Ctrl+Shift+J conflict open)
- [ ] What the user just made stays on screen after create (yes for words and translations)
- [ ] The playbook's identity, honesty, kit and rubric gates pass (honesty fails: privacy line, morphology, Zipf, readability, badges)

## 9. Test data left in the Conclaude account

All private, nothing published, shared or sent:
- Vocabulary words: **madrugada** (no meaning), **cansado** ("tired (TEST card)", adjective; reviewed once, quizzed once), **apple**, **manzana - apple**, **pan - bread**, **queso - cheese**, **leche - milk** (the last five from the deck import).
- Deck **TEST Grade 7 Unit 3 food words** ("TEST deck for class vocabulary walk"), 5 words.
- Progress changed by the review and quiz: 16 points, streak 1.
- Translation glossary term **train station → estación ferroviaria** (saved in Translation and persists); Translation settings left on Document mode, To Spanish, formal register.
- Uploaded test file **TEST-language-walk.srt** (two subtitle lines) translated in Document mode; not downloaded or kept as DTU. Translations were not saved or kept as DTU.
- Not created: no analyses, grammars, corpora, Study cards or published items.
