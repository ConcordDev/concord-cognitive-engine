// Which backend calls a lens source file makes (used by verify-lens-backends.mjs).

// Detection regexes — fixed to handle TypeScript generics (`lensRun<T>(...)`)
// and `api.get('/path')` / `apiClient.get('/path')` style calls. Without
// these the verifier under-detects badly: e.g. `lensRun<SearchResult>(...)`
// in app/lenses/sessions/page.tsx doesn't match `\blensRun\(`.
// `callMacro` and `runMacro` are intentionally excluded — several components
// define local `callMacro(action, input)` / `runMacro(action, input)` helpers
// that pre-bind the domain and take just the macro name. Treating that first
// arg as a domain produces false positives. Only `runDomain` (apiHelpers.lens)
// and `lensRun` (@/lib/api/client) canonically take (domain, action) order.
const MACRO_CALL_RE = /\b(?:runDomain|lensRun)(?:<[^>(]*>)?\(\s*["'`]([a-zA-Z0-9_.\-]+)["'`]/g;
const GENERIC_HOOK_RE = /useLensData\(|useRunArtifact\(|useLensArtifact\(/;
const API_PATH_RE = /["'`](\/api\/[a-zA-Z0-9/_.\-]*)/g;
// `api.get('/path')`, `api.post('/path', ...)`, `apiClient.get(...)` etc.
const API_CLIENT_RE = /\b(?:api|apiClient)\.(?:get|post|put|delete|patch)\(\s*["'`](\/api\/[a-zA-Z0-9/_.\-]*)/g;

// `lensRun(DOMAIN, name)` where DOMAIN is a same-file string constant
// (`const DOMAIN = 'inheritance'`). An identifier with no such constant is
// not counted — it could be anything.
const MACRO_IDENT_RE = /\b(?:runDomain|lensRun)(?:<[^>(]*>)?\(\s*([A-Za-z_$][\w$]*)\s*,/g;

// `lensRun({ domain: 'inheritance', action, input, inlineError: true })`:
// the spec-object form that @/lib/api/client's lensRun also accepts. Only a
// string-literal domain that opens the object counts; `domain: someVar`
// and a spec with no domain key are not counted.
const MACRO_SPEC_RE = /\blensRun(?:<[^>(]*>)?\(\s*\{\s*domain\s*:\s*["'`]([a-zA-Z0-9_.\-]+)["'`]/g;

export function scanLensCalls(src) {
  const calledDomains = new Set();
  const apiPaths = new Set();
  for (const m of src.matchAll(MACRO_CALL_RE)) calledDomains.add(m[1]);
  for (const m of src.matchAll(MACRO_SPEC_RE)) calledDomains.add(m[1]);
  for (const m of src.matchAll(MACRO_IDENT_RE)) {
    const c = src.match(new RegExp(String.raw`\bconst\s+${m[1].replace(/\$/g, '\\$')}\s*(?::\s*string\s*)?=\s*["'\`]([a-zA-Z0-9_.\-]+)["'\`]`));
    if (c) calledDomains.add(c[1]);
  }
  for (const m of src.matchAll(API_PATH_RE)) apiPaths.add(m[1].replace(/\/+$/, ''));
  for (const m of src.matchAll(API_CLIENT_RE)) apiPaths.add(m[1].replace(/\/+$/, ''));
  return { calledDomains, apiPaths, usesGeneric: GENERIC_HOOK_RE.test(src) };
}
