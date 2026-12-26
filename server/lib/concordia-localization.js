
// AU-02 localization framework. String-table extraction over
// REAL authored strings: quest title/description/moral-branch/
// breadcrumb text via the AD-A21 panel shape, plus caller-
// supplied UI strings. Keys are deterministic
// (quest.<id>.title etc). Validation names missing translations
// and {placeholder} mismatches per locale. Fallback chain:
// exact locale -> language part -> source locale -> key itself
// (named, never silent). NO locale is invented and nothing is
// machine-translated: locales exist only if the caller supplies
// a table; today that means source strings only, every other
// locale missing-named. Editor look proof-blocked-editor.
// Behind cf.ui.localization (default OFF).
import { buildDialoguePanel } from "./concordia-dialogue-panel.js";
export const SOURCE_LOCALE = "en";
export function extractStringTable({ quests = [],
    uiStrings = {} } = {}) {
  const table = {}, problems = [];
  const put = (key, text, origin) => {
    if (typeof text !== "string" || !text.trim()) return;
    if (table[key] && table[key].text !== text)
      {problems.push({ key, reason: "duplicate-key-different-text",
        kept: table[key].origin, dropped: origin });}
    else table[key] = { text, origin };
  };
  for (const quest of Array.isArray(quests) ? quests : []) {
    const panel = buildDialoguePanel(quest);
    if (!panel.ok) { problems.push({ key: null,
      reason: panel.reason }); continue; }
    const counts = {};
    for (const line of panel.lines) {
      counts[line.kind] = (counts[line.kind] ?? 0) + 1;
      put(`quest.${quest.id}.${line.kind}.${counts[line.kind]}`,
        line.text, `content/quests quest ${quest.id}`);
    }
    for (const choice of panel.choices)
      {if (choice.consequence)
        {put(`quest.${quest.id}.choice.${choice.id}.consequence`,
          choice.consequence, `content/quests quest ${quest.id}`);}}
  }
  for (const [key, text] of Object.entries(uiStrings ?? {}))
    {put(`ui.${key}`, text, "caller-supplied UI string");}
  const keys = Object.keys(table).sort();
  return { sourceLocale: SOURCE_LOCALE,
    strings: Object.fromEntries(keys.map((k) => [k, table[k]])),
    keys, problems,
    counts: { strings: keys.length, problems: problems.length,
      quests: (Array.isArray(quests) ? quests : []).length },
    honestEmpty: keys.length === 0 };
}
const placeholders = (s) =>
  [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
export function validateLocale(table, locale, translations = {}) {
  const keys = table?.keys ?? [];
  const missing = [], placeholderMismatches = [], extra = [];
  for (const key of keys) {
    const t = translations?.[key];
    if (typeof t !== "string" || !t.trim()) { missing.push(key); continue; }
    const want = placeholders(table.strings[key].text);
    const got = placeholders(t);
    if (want.join(",") !== got.join(","))
      {placeholderMismatches.push({ key, want, got });}
  }
  for (const key of Object.keys(translations ?? {}))
    {if (!keys.includes(key)) extra.push(key);}
  return { locale, total: keys.length,
    translated: keys.length - missing.length,
    missing, placeholderMismatches, extra: extra.sort(),
    complete: missing.length === 0
      && placeholderMismatches.length === 0,
    note: "missing named, never machine-translated to fill" };
}
export function localize(table, locales, locale, key) {
  const chain = [locale, String(locale ?? "").split("-")[0],
    SOURCE_LOCALE].filter((v, i, a) => v && a.indexOf(v) === i);
  for (const loc of chain) {
    const text = loc === SOURCE_LOCALE
      ? table?.strings?.[key]?.text
      : locales?.[loc]?.[key];
    if (typeof text === "string" && text.trim())
      {return { key, text, localeUsed: loc,
        fellBack: loc !== locale };}
  }
  return { key, text: key, localeUsed: null, fellBack: true,
    reason: "no-translation-and-no-source-string; key shown, named" };
}
export function localizationReport({ quests = [], uiStrings = {},
    locales = {} } = {}) {
  const table = extractStringTable({ quests, uiStrings });
  const supplied = Object.keys(locales ?? {}).sort();
  return { table,
    locales: supplied.map((loc) =>
      validateLocale(table, loc, locales[loc])),
    suppliedLocales: supplied,
    localesNote: supplied.length === 0
      ? "no translation tables supplied; source locale only, no fake locale created"
      : "only caller-supplied locales validated",
    editorProof: "proof-blocked-editor (in-client text rendering/overflow)" };
}
