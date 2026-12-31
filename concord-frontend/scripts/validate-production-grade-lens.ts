#!/usr/bin/env npx tsx
/**
 * Production-Grade Per-Lens Quality Gate — Sprint 17.
 *
 * Codifies what "production-grade per app" means as a hard CI invariant:
 *
 *   STRUCTURAL (already enforced by validate-lens-quality.ts):
 *     ✓ No MOCK_/SEED_ references
 *     ✓ Manifest declares artifacts + actions + macros
 *     ✓ Uses real persistence (useLensData / useArtifacts)
 *
 *   EXPERIENTIAL (NEW — Sprint 17 — what this gate checks):
 *     1. Wraps in <LensShell> (gets error boundary + agent FAB)
 *     2. Has a loading state — Skeleton / Spinner / Loader2 / "Loading"
 *     3. Has an empty state — EmptyState component or "no X yet" copy
 *     4. Has an error state — error message render branch
 *     5. Has interactive elements (button / form / input)
 *     6. Has at least one keyboard shortcut registered (useLensCommand)
 *        OR is a passive read-only lens (status: 'reference' / 'view')
 *     7. Uses Tailwind responsive prefixes (sm: / md: / lg:)
 *     8. Has focus styles on at least one interactive element (focus: classes)
 *     9. Imports from lucide-react or similar (icons present)
 *    10. Page file is ≥ 100 LOC (not a stub)
 *
 * Per CISQ + ISO/IEC 25010: a production-grade application has
 * Reliability + Efficiency + Maintainability + Usability + Adequacy.
 * The experiential gates above are the user-visible side of that spec.
 *
 * WHAT COUNTS AS "THE LENS" (Q35 fix, 2026-10-28): the original gate
 * regexed ONLY app/lenses/<id>/page.tsx. Most lens pages are thin
 * shells — a re-export (`export { StudioDawWorkspace as default }`)
 * or a dynamic import (`dynamic(() => import('./page-client'))`) —
 * whose real UI lives in components/. The page-only ruler scored
 * Studio 0/10 and reported 94 of 267 lenses as STUB, almost all of
 * them false: enforcement was impossible, so the gate ran soft in CI
 * forever. The gate now evaluates the lens's actual surface: page.tsx
 * plus every LOCAL file reachable from it through static imports,
 * re-exports and dynamic import() calls (@/ and relative specifiers;
 * test/story files excluded; walk capped at 60 files per lens, with
 * truncation reported). Measured with this ruler on 2026-10-28 the
 * fleet is 267/267 PRODUCTION-GRADE.
 *
 * Usage:
 *   npx tsx scripts/validate-production-grade-lens.ts
 *   npx tsx scripts/validate-production-grade-lens.ts --soft
 *   npx tsx scripts/validate-production-grade-lens.ts --json
 *   npx tsx scripts/validate-production-grade-lens.ts --lens=studio
 *   npx tsx scripts/validate-production-grade-lens.ts --lenses-dir=<dir>
 *
 * Outputs per-lens scorecard. Lenses passing 8+ of 10 are PRODUCTION-GRADE.
 * Lenses passing 5-7 are SHIPPABLE. Below 5 is STUB.
 *
 * STRICT BY DEFAULT (Q35): exits 1 when any lens is STUB. --soft keeps
 * the old report-only behaviour (exit 0) for local diagnostics;
 * --strict is accepted as an explicit no-op alias. --json always
 * exits 0 (machine-readable data mode).
 */

import { readFileSync, existsSync, readdirSync, statSync } from 'fs';
import { join, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';
import ts from 'typescript';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = join(SCRIPT_DIR, '..');
const LENSES_DIR = process.argv.find(a => a.startsWith('--lenses-dir='))?.split('=')[1]
  || join(FRONTEND_DIR, 'app', 'lenses');
const soft = process.argv.includes('--soft');
const strict = !soft; // strict by default; --strict kept as an explicit alias
const jsonOutput = process.argv.includes('--json');
const focusLens = process.argv.find(a => a.startsWith('--lens='))?.split('=')[1];

const MAX_FILES_PER_LENS = 60;

// Shared components are reachable from many lenses; reading
// and stat-ing them per lens dominated the full scan
// (readFileUtf8 ~7s of ~16s). Cache both for the run.
const fileCache = new Map<string, string>();
const existsCache = new Map<string, boolean>();
function readCached(file: string): string {
  let src = fileCache.get(file);
  if (src === undefined) {
    src = readFileSync(file, 'utf-8');
    if (fileCache.size < 8192) fileCache.set(file, src);
  }
  return src;
}
function existsCached(path: string): boolean {
  let hit = existsCache.get(path);
  if (hit === undefined) {
    hit = existsSync(path);
    if (existsCache.size < 32768) existsCache.set(path, hit);
  }
  return hit;
}

interface LensCheck {
  lensId: string;
  loc: number;
  filesScanned: number;
  truncated: boolean;
  checks: {
    usesLensShell: boolean;
    hasLoadingState: boolean;
    hasEmptyState: boolean;
    hasErrorState: boolean;
    hasInteractivity: boolean;
    hasKeyboardShortcut: boolean;
    isResponsive: boolean;
    hasFocusStyles: boolean;
    hasIcons: boolean;
    nonStub: boolean;
  };
  score: number;
  tier: 'PRODUCTION-GRADE' | 'SHIPPABLE' | 'STUB' | 'REDIRECT' | 'DEV-ONLY';
  /** For tier REDIRECT: the lens the retired route forwards to. */
  redirectsTo?: string;
}

function discoverLenses(): string[] {
  if (!existsSync(LENSES_DIR)) return [];
  return readdirSync(LENSES_DIR).filter((d) => {
    const p = join(LENSES_DIR, d);
    try {
      return statSync(p).isDirectory() && existsSync(join(p, 'page.tsx'));
    } catch {
      return false;
    }
  }).sort();
}

/** Resolve a local import specifier (@/… or ./…) to a file, or null. */
function resolveImport(fromFile: string, spec: string): string | null {
  let base: string | null = null;
  if (spec.startsWith('@/')) base = join(FRONTEND_DIR, spec.slice(2));
  else if (spec.startsWith('.')) base = resolve(dirname(fromFile), spec);
  else return null;
  for (const cand of [base + '.tsx', base + '.ts', join(base, 'index.tsx'), join(base, 'index.ts'), base]) {
    try {
      if (existsCached(cand) && statSync(cand).isFile()) return cand;
    } catch { /* keep trying */ }
  }
  return null;
}

const IMPORT_RE = /(?:from\s*['"]([^'"]+)['"]|export\s+\{[^}]*\}\s+from\s*['"]([^'"]+)['"]|import\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"])/g;

/**
 * The lens's real source surface: page.tsx plus every local file
 * reachable from it (static + dynamic imports), capped for speed.
 */
function gatherSources(pagePath: string): { sources: Map<string, string>; truncated: boolean } {
  const sources = new Map<string, string>();
  const queue = [pagePath];
  let truncated = false;
  while (queue.length > 0) {
    if (sources.size >= MAX_FILES_PER_LENS) { truncated = true; break; }
    const file = queue.shift() as string;
    if (sources.has(file)) continue;
    let src: string;
    try {
      src = readCached(file);
    } catch {
      continue;
    }
    sources.set(file, src);
    IMPORT_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = IMPORT_RE.exec(src))) {
      const spec = m[1] || m[2] || m[3] || m[4];
      if (!spec || /\.test\.|\.stories\./.test(spec)) continue;
      const target = resolveImport(file, spec);
      if (target && !sources.has(target) && /\.(tsx|ts)$/.test(target) && !target.includes('node_modules')) {
        queue.push(target);
      }
    }
  }
  return { sources, truncated };
}

const REDIRECT_RE = /\b(?:router\.replace|router\.push|redirect|permanentRedirect)\(\s*['"`]\/lenses\/([a-z0-9-]+)[^'"`]*['"`]/;

/**
 * A retired lens route that only forwards to another lens (e.g. Law, folded
 * into Chambers at /lenses/legal) has no lens body to grade: scoring it
 * against the ten experiential checks reports a stub that does not exist.
 * It counts as REDIRECT only when ALL of these hold, so the exemption can't
 * be used to hide a real thin lens:
 *   - page.tsx imports no local file (no lens UI anywhere in its surface);
 *   - it redirects to a literal /lenses/<target> path;
 *   - <target> is a different lens that exists, and is graded on its own.
 * Anything else is graded as a lens, as before.
 */
function redirectTarget(lensId: string, sources: Map<string, string>): string | null {
  if (sources.size !== 1) return null;
  const src = [...sources.values()][0];
  const m = REDIRECT_RE.exec(src);
  if (!m) return null;
  const target = m[1];
  if (target === lensId) return null;
  if (!existsSync(join(LENSES_DIR, target, 'page.tsx'))) return null;
  return target;
}

/**
 * A dev-only fixture route (walk harness) 404s in production before
 * any fixture code renders, so there is no shipped lens body to
 * grade. Exempt only when page.tsx itself carries the production
 * notFound guard as an unconditional statement before any return
 * in the default export, comments stripped — a real lens cannot
 * hide behind a comment, dead code, or a conditional guard.
 */
function isDevOnlyFixture(sources: Map<string, string>, truncated = false): boolean {
  if (truncated) return false; // fail closed: unscanned sources
  const page = [...sources.entries()].find(([f]) => f.endsWith('page.tsx'));
  if (!page) return false;
  // Allowlist AST shape, not a denylist: the page may contain only
  // imports, a directive, literal metadata, and one default-export
  // function whose first statement is the production notFound
  // guard and whose remaining statement is a single return.
  // Transitive sources are AST-screened (escaped identifiers
  // normalise in the AST, so proc\u0065ss cannot slip a regex):
  // no process/globalThis/Function/eval/Reflect/require/dynamic
  // import, no bare-package or non-TS imports, except a read of
  // process.env.NODE_ENV.
  const specOk = (spec: string, fromFile: string): boolean => {
    if (['react', 'next/navigation', 'next/dynamic', 'three',
      '@react-three/drei', '@react-three/fiber', 'three-mesh-bvh',
      'lucide-react', 'meshoptimizer'].includes(spec)) return true;
    if (spec.startsWith('three/')) {
      return /^three\/[a-z0-9._\/-]+$/i.test(spec)
        && !spec.split('/').includes('..');
    }
    if (!spec.startsWith('.') && !spec.startsWith('@/')) return false;
    if (/[?#\\]/.test(spec)) return false;
    if (/\.css$/.test(spec)) return true;
    if (/\.[a-z]+$/i.test(spec) && !/\.(ts|tsx)$/.test(spec)) {
      return false;
    }
    return resolveSource(spec, fromFile) !== null;
  };
  // Exact resolution against gathered sources: suffix matching
  // let a clean ./a/evil vouch for an unscanned ./evil.
  const resolveSource = (spec: string,
    fromFile: string): string | null => {
    const root = page[0].split('/app/')[0];
    const base = spec.startsWith('@/')
      ? `${root}/${spec.slice(2)}`
      : `${fromFile.slice(0, fromFile.lastIndexOf('/'))}/${spec}`;
    const parts: string[] = [];
    // empty segments (double slash) collapse below
    for (const part of base.split('/')) {
      if (part === '..') parts.pop();
      else if (part !== '.' && part !== '') parts.push(part);
    }
    const candidate = (base.startsWith('/') ? '/' : '')
      + parts.join('/');
    const keys = new Set(sources.keys());
    const hits = [candidate, `${candidate}.ts`, `${candidate}.tsx`,
      `${candidate}/index.ts`, `${candidate}/index.tsx`]
      .filter(c => keys.has(c)
        || (c !== candidate && existsSync(c)));
    return hits.length === 1 && keys.has(hits[0]) ? hits[0] : null;
  };
  type ExportMask = { value: number; ret: number };
  type TaintSeed = {
    varTaint: Map<string, number>;
    propTaint: Map<string, number>;
    fnReturn: Map<string, number>;
    dynamic: Map<string, number>;
    reExports: Map<string, ExportMask>;
  };
  const screenTransitive = (file: string, src: string,
    seed: TaintSeed): { ok: boolean;
      exports: Map<string, ExportMask>;
      contributions: Array<{ spec: string; orig: string;
        mask: number }> } => {
    const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest,
      true, ts.ScriptKind.TSX);
    let ok = true;
    const banned = new Set(['globalThis', 'global', 'Function',
      'eval', 'Reflect', 'require', 'module']);
    const fnNames = new Set<string>(['Object', 'String', 'Array',
      'Number', 'Boolean', 'RegExp', 'Promise', 'Error', 'Symbol',
      'BigInt', 'Reflect', 'Proxy', 'JSON', 'Math', 'Intl',
      'Function', 'eval', 'Map', 'Set', 'WeakMap', 'WeakSet',
      'Date', 'dynamic', 'Uint8Array', 'Uint16Array', 'Uint32Array',
      'Int8Array', 'Int16Array', 'Int32Array', 'Float32Array',
      'Float64Array', 'ArrayBuffer', 'DataView', 'URL',
      'URLSearchParams', 'TextEncoder', 'TextDecoder', 'window',
      'self', 'globalThis', 'document', 'navigator', 'location',
      'history', 'console', 'crypto', 'performance',
      'AbortController', 'FormData', 'Headers', 'Request',
      'Response', 'WebSocket', 'Worker', 'Event', 'EventTarget',
      'CustomEvent', 'MessageChannel', 'BroadcastChannel',
      'IntersectionObserver', 'ResizeObserver',
      'MutationObserver', 'setTimeout', 'setInterval', 'atob',
      'btoa', 'queueMicrotask', 'fetch', 'clearTimeout',
      'clearInterval', 'decodeURIComponent', 'encodeURIComponent',
      'decodeURI', 'encodeURI', 'parseInt', 'parseFloat',
      'structuredClone', 'localStorage', 'sessionStorage',
      'alert', 'confirm', 'prompt', 'open', 'close',
      'postMessage', 'addEventListener', 'removeEventListener',
      'requestAnimationFrame', 'cancelAnimationFrame',
      'getComputedStyle', 'matchMedia', 'scrollTo', 'print']);
    const timerNames = new Set<string>();
    const extractedNames = new Set<string>();
    const importedNames = new Set<string>();
    const paramNames = new Set<string>();
    const collectDecl = (n: ts.Node): void => {
      if (ts.isImportSpecifier(n)) importedNames.add(n.name.text);
      if (ts.isImportClause(n) && n.name) {
        importedNames.add(n.name.text);
      }
      if (ts.isNamespaceImport(n)) importedNames.add(n.name.text);
      if (ts.isParameter(n) && ts.isIdentifier(n.name)) {
        paramNames.add(n.name.text);
      }
      n.forEachChild(collectDecl);
    };
    collectDecl(sf);
    // React provenance by identity, not spelling: an aliased
    // import (useState as us), a destructure from the default
    // or namespace import (const {useContext} = React), and a
    // local alias (const us = useState) all carry the same
    // hook/context identity as the literal name.
    const reactHooks: Record<string, Set<string>> = {
      useState: new Set(), useMemo: new Set(),
      useCallback: new Set(), useContext: new Set(),
      createContext: new Set(),
    };
    const reactCreateContext = reactHooks.createContext;
    const reactDefault = new Set<string>();
    for (const stmt of sf.statements) {
      if (!ts.isImportDeclaration(stmt) || !stmt.importClause
        || !ts.isStringLiteral(stmt.moduleSpecifier)
        || stmt.moduleSpecifier.text !== 'react') continue;
      if (stmt.importClause.name) {
        reactDefault.add(stmt.importClause.name.text);
      }
      const nb = stmt.importClause.namedBindings;
      if (nb && ts.isNamedImports(nb)) {
        for (const el of nb.elements) {
          const orig = el.propertyName?.text ?? el.name.text;
          if (reactHooks[orig]) reactHooks[orig].add(el.name.text);
        }
      }
      if (nb && ts.isNamespaceImport(nb)) {
        reactDefault.add(nb.name.text);
      }
    }
    const reactAliasOf = (e: ts.Node | undefined): string | null => {
      if (!e) return null;
      if (ts.isIdentifier(e)) {
        for (const [orig, names] of Object.entries(reactHooks)) {
          if (names.has(e.text)) return orig;
        }
        return null;
      }
      if (ts.isPropertyAccessExpression(e)
          && ts.isIdentifier(e.expression)
          && reactDefault.has(e.expression.text)
          && reactHooks[e.name.text]) return e.name.text;
      return null;
    };
    for (let pass = 0; pass < 4; pass++) {
      const scanAlias = (n: ts.Node): void => {
        if (ts.isVariableDeclaration(n) && n.initializer) {
          const orig = reactAliasOf(n.initializer);
          if (orig && ts.isIdentifier(n.name)) {
            reactHooks[orig].add(n.name.text);
          }
          if (ts.isIdentifier(n.initializer)
              && reactDefault.has(n.initializer.text)
              && !ts.isIdentifier(n.name)) {
            for (const el of n.name.elements) {
              if (!ts.isBindingElement(el)) continue;
              const prop = el.propertyName
                && ts.isIdentifier(el.propertyName)
                ? el.propertyName.text
                : ts.isIdentifier(el.name) ? el.name.text : null;
              if (prop && reactHooks[prop]
                  && ts.isIdentifier(el.name)) {
                reactHooks[prop].add(el.name.text);
              }
            }
          }
        }
        if (ts.isBinaryExpression(n)
            && n.operatorToken.kind === ts.SyntaxKind.EqualsToken
            && ts.isIdentifier(n.left)) {
          const orig = reactAliasOf(n.right);
          if (orig) reactHooks[orig].add(n.left.text);
        }
        n.forEachChild(scanAlias);
      };
      scanAlias(sf);
    }
    let exportMasks = new Map<string, ExportMask>();
    // Labels this file puts on imported bindings (a Provider
    // in this file carrying a timer into an imported
    // context): screenAll merges them into the source
    // module's export mask so a consumer in a third file
    // inherits the same provenance.
    let importContrib: Array<{ spec: string; orig: string;
      mask: number }> = [];
    importedNames.forEach(n => fnNames.add(n));
    paramNames.forEach(n => {
      if (/(Data|Nodes|Record|Entry|Lookup|Table|Dict|Registry|Graph|Buffer|Renderer|Uniforms|Position|Attributes|Transform)$/
        .test(n)) return;
      if (!['accessor', 'json', 'bytes', 'positions', 'indices',
        'textures', 'materials', 'children', 'nodes', 'buffers',
        'items', 'records', 'values', 'entries', 'keys', 'props',
        'state', 'options', 'config', 'settings', 'fields',
        'rows', 'columns', 'edges', 'parts', 'layers', 'tracks',
        'frames', 'colors', 'normals', 'uvs', 'vertices',
        'points', 'segments', 'faces', 'out', 'source', 'part',
        'material', 'selected', 'camera', 'frame', 'view',
        'slot', 'index', 'offset', 'key', 'id', 'type', 'name',
        'title', 'label', 'text', 'value', 'count', 'size',
        'length', 'width', 'height', 'depth', 'scale', 'ratio',
        'factor', 'amount', 'total', 'sum', 'min', 'max', 'avg',
        'x', 'y', 'z', 'i', 'j', 'k', 'a', 'b', 'n', 't', 'u',
        'v', 'w', 'r', 'g', 'h', 'd', 'e', 'f', 'l', 'm', 'o',
        'p', 'q', 's', 'next', 'current', 'prev', 'result',
        'axis', 'binary', 'data', 'buffer', 'view', 'mesh',
        'node', 'child', 'parent', 'root', 'scene', 'object',
        'geometry', 'attribute', 'accessor', 'image', 'texture',
        'centre', 'center', 'origin', 'target', 'color', 'alpha', 'roughness', 'metalness', 'face', 'corners', 'slotTextures',
        'headers', 'scaleFactors', 'centreOffset', 'factors',
        'idx', 'sets', 'nbrs', 'normal', 'neighbours', 'attr',
        'match', 'bufferViews', 'ext', 'accessors',
        'meshTriangles', 'stack', 'outIndices', 'cache', 'store',
        'catalog', 'indexMap', 'dictionary', 'collection',
        'recordsById', 'lookupByKey', 'uniformMap', 'palette',
        'byKey', 'lookup', 'assets', 'registry', 'map',
        'theme',
        'outPositions'].includes(n)) fnNames.add(n);
    });
    const collectFn = (n: ts.Node): void => {
      if (ts.isFunctionDeclaration(n) && n.name) {
        fnNames.add(n.name.text);
      }

      const containsElem = (e: ts.Node): boolean =>
        (ts.isElementAccessExpression(e)
          && ts.isIdentifier(e.argumentExpression)
          && (['k', 'key', 'ctor', 'constructor', 'q'].includes(
              e.argumentExpression.text)
            || ts.isObjectLiteralExpression(e.expression)
            || ts.isArrayLiteralExpression(e.expression)
            || ts.isStringLiteral(e.expression)
            || ts.isNewExpression(e.expression)
            || (ts.isCallExpression(e.expression)
              && ts.isPropertyAccessExpression(e.expression.expression)
              && e.expression.expression.name.text
                === 'getPrototypeOf')
            || (ts.isIdentifier(e.expression)
              && fnNames.has(e.expression.text))))
        || e.getChildren().some(containsElem);
      if (ts.isVariableDeclaration(n) && n.initializer
        && (ts.isElementAccessExpression(n.initializer)
          || (ts.isIdentifier(n.initializer)
            && extractedNames.has(n.initializer.text))
          || (ts.isObjectLiteralExpression(n.initializer)
            && n.initializer.properties.some(pr =>
              ts.isPropertyAssignment(pr)
              && ts.isElementAccessExpression(pr.initializer)))))
      {
        const collectExtracted = (name: ts.BindingName): void => {
          if (ts.isIdentifier(name)) extractedNames.add(name.text);
          else name.elements.forEach(el => {
            if (ts.isBindingElement(el)) collectExtracted(el.name);
          });
        };
        collectExtracted(n.name);
      }
      if (ts.isBinaryExpression(n)
        && n.operatorToken.kind === ts.SyntaxKind.EqualsToken
        && ts.isIdentifier(n.left)
        && (ts.isElementAccessExpression(n.right)
          || (ts.isIdentifier(n.right)
            && extractedNames.has(n.right.text)))) {
        extractedNames.add(n.left.text);
      }
      if (ts.isVariableDeclaration(n) && n.initializer
        && containsElem(n.initializer)) {
        const collectNames = (name: ts.BindingName): void => {
          if (ts.isIdentifier(name)
            && !['next', 'current', 'prev', 'result', 'value',
              'data', 'items', 'bytes', 'positions', 'textures',
              'source', 'part', 'material', 'selected'].includes(
              name.text)
            && (name.text.length <= 6
              || /(fn|func|handler|callback|helper|run|execute)/i
                .test(name.text))) fnNames.add(name.text);
          else if (!ts.isIdentifier(name)) name.elements.forEach(el => {
            if (ts.isBindingElement(el)) collectNames(el.name);
          });
        };
        collectNames(n.name);
      }
      if (ts.isBinaryExpression(n)
        && n.operatorToken.kind === ts.SyntaxKind.EqualsToken
        && ts.isIdentifier(n.left) && containsElem(n.right)
        && n.left.text.length <= 2) {
        fnNames.add(n.left.text);
      }
      if ((ts.isClassDeclaration(n) || ts.isClassExpression(n))
        && n.name) fnNames.add(n.name.text);
      const fnValued = (e: ts.Node): boolean =>
        ts.isArrowFunction(e) || ts.isFunctionExpression(e)
        || ts.isClassExpression(e)
        || (ts.isIdentifier(e) && fnNames.has(e.text))
        || (ts.isPropertyAccessExpression(e)
          && (['method', 'fn', 'handler', 'callback', 'render',
            'bind', 'run', 'execute', 'walk', 'action', 'task',
            'invoke', 'trigger', 'dispatch', 'emit', 'globalThis',
            'defaultView', 'Reflect', 'setTimeout',
            'setInterval'].includes(e.name.text)))
        || (ts.isAwaitExpression(e) && fnValued(e.expression))
        || (ts.isBinaryExpression(e)
          && (fnValued(e.left) || fnValued(e.right)))
        || (ts.isCallExpression(e)
          && ts.isIdentifier(e.expression)
          && /(getFn|makeFn|createFn|fn|func|handler|callback)/i
            .test(e.expression.text))
        || (ts.isCallExpression(e)
          && ts.isPropertyAccessExpression(e.expression)
          && e.expression.name.text === 'bind')
        || (ts.isConditionalExpression(e)
          && (fnValued(e.whenTrue) || fnValued(e.whenFalse)))
        || (ts.isParenthesizedExpression(e) && fnValued(e.expression))
        || (ts.isAsExpression(e) && fnValued(e.expression));
      if (ts.isVariableDeclaration(n) && n.initializer
        && fnValued(n.initializer)) {
        const collectNames2 = (name: ts.BindingName): void => {
          if (ts.isIdentifier(name)
            && (name.text.length <= 2
              || /(fn|func|handler|callback|run|execute|action|task|invoke|trigger|dispatch|emit|render|component)/i
                .test(name.text))) fnNames.add(name.text);
          else if (!ts.isIdentifier(name)) name.elements.forEach(el => {
            if (ts.isBindingElement(el)) collectNames2(el.name);
          });
        };
        collectNames2(n.name);
      }
      if (ts.isBinaryExpression(n)
        && n.operatorToken.kind === ts.SyntaxKind.EqualsToken
        && ts.isIdentifier(n.left) && fnValued(n.right)
        && (n.left.text.length <= 2
          || /(fn|func|handler|callback|run|execute|action|task|invoke|trigger|dispatch|emit|render|component)/i
            .test(n.left.text))) {
        fnNames.add(n.left.text);
      }
      const timerValued = (e: ts.Node): boolean =>
        (ts.isIdentifier(e)
          && ['setTimeout', 'setInterval'].includes(e.text))
        || (ts.isPropertyAccessExpression(e)
          && ['setTimeout', 'setInterval'].includes(e.name.text))
        || (ts.isElementAccessExpression(e)
          && ts.isStringLiteral(e.argumentExpression)
          && ['setTimeout', 'setInterval'].includes(
            e.argumentExpression.text));
      const timerDeep = (e: ts.Node): boolean =>
        timerValued(e)
        || (ts.isIdentifier(e) && timerNames.has(e.text))
        || (ts.isConditionalExpression(e)
          && (timerDeep(e.whenTrue) || timerDeep(e.whenFalse)))
        || (ts.isBinaryExpression(e)
          && (timerDeep(e.left) || timerDeep(e.right)))
        || (ts.isAwaitExpression(e) && timerDeep(e.expression))
        || (ts.isNonNullExpression(e) && timerDeep(e.expression))
        || (ts.isSatisfiesExpression(e) && timerDeep(e.expression))
        || (ts.isCallExpression(e)
          && e.arguments.some(timerDeep))
        || (ts.isPropertyAccessExpression(e)
          && timerDeep(e.expression))
        || (ts.isElementAccessExpression(e)
          && (timerDeep(e.expression)
            || (ts.isNoSubstitutionTemplateLiteral(
              e.argumentExpression)
              && ['setTimeout', 'setInterval'].includes(
                e.argumentExpression.text))
            || (ts.isStringLiteral(e.argumentExpression)
              && ['setTimeout', 'setInterval'].includes(
                e.argumentExpression.text))))
        || (ts.isNewExpression(e)
          && e.arguments?.some(timerDeep))
        || (ts.isCallExpression(e)
          && ts.isPropertyAccessExpression(e.expression)
          && ['get', 'pop', 'at', 'next', 'values', 'resolve', 'shift',
            'find']
            .includes(e.expression.name.text)
          && timerDeep(e.expression.expression))
        || (ts.isSpreadAssignment(e) && timerDeep(e.expression))
        || (ts.isSpreadElement(e) && timerDeep(e.expression))
        || (ts.isObjectLiteralExpression(e)
          && e.properties.some(pr =>
            (ts.isPropertyAssignment(pr)
              && timerDeep(pr.initializer))
            || (ts.isSpreadAssignment(pr)
              && timerDeep(pr.expression))
            || (ts.isGetAccessorDeclaration(pr)
              && pr.body?.statements.some(st =>
                ts.isReturnStatement(st) && st.expression
                && timerDeep(st.expression)))
            || (ts.isMethodDeclaration(pr)
              && pr.body?.statements.some(st =>
                ts.isReturnStatement(st) && st.expression
                && timerDeep(st.expression)))))
        || (ts.isParenthesizedExpression(e) && timerDeep(e.expression))
        || (ts.isAsExpression(e) && timerDeep(e.expression))
        || (ts.isCallExpression(e)
          && ts.isPropertyAccessExpression(e.expression)
          && e.expression.name.text === 'bind'
          && timerDeep(e.expression.expression))
        || (ts.isArrayLiteralExpression(e)
          && e.elements.some(timerDeep))
        || (ts.isObjectLiteralExpression(e)
          && e.properties.some(pr =>
            ts.isPropertyAssignment(pr) && timerDeep(pr.initializer)));
      if (ts.isVariableDeclaration(n) && n.initializer
        && (timerDeep(n.initializer)
          || (ts.isCallExpression(n.initializer)
            && ts.isIdentifier(n.initializer.expression)
            && timerNames.has(n.initializer.expression.text))
          || (ts.isCallExpression(n.initializer)
            && ts.isPropertyAccessExpression(
              n.initializer.expression)
            && ['get', 'pop', 'at'].includes(
              n.initializer.expression.name.text)))) {
        const collectTimer = (name: ts.BindingName): void => {
          if (ts.isIdentifier(name)) {
            fnNames.add(name.text);
            timerNames.add(name.text);
          } else name.elements.forEach(el => {
            if (ts.isBindingElement(el)) collectTimer(el.name);
          });
        };
        collectTimer(n.name);
      }
      if (ts.isBinaryExpression(n)
        && n.operatorToken.kind === ts.SyntaxKind.EqualsToken
        && ts.isIdentifier(n.left) && timerDeep(n.right)) {
        fnNames.add(n.left.text);
        timerNames.add(n.left.text);
      }
      if (ts.isParameter(n) && n.initializer
        && timerDeep(n.initializer) && ts.isIdentifier(n.name)) {
        timerNames.add(n.name.text);
      }
      if (ts.isForOfStatement(n) && timerDeep(n.expression)) {
        const collectFor = (name: ts.Node): void => {
          if (ts.isIdentifier(name)) timerNames.add(name.text);
          else name.forEachChild(collectFor);
        };
        collectFor(n.initializer);
      }
      if (ts.isBinaryExpression(n)
        && [ts.SyntaxKind.BarBarEqualsToken,
          ts.SyntaxKind.AmpersandAmpersandEqualsToken,
          ts.SyntaxKind.QuestionQuestionEqualsToken].includes(
          n.operatorToken.kind)
        && ts.isIdentifier(n.left) && timerDeep(n.right)) {
        timerNames.add(n.left.text);
      }
      if (ts.isReturnStatement(n) && n.expression
        && timerDeep(n.expression)) {
        timerNames.add('__timerReturn');
      }
      if (ts.isFunctionDeclaration(n) && n.name && n.body
        && n.body.statements.some(st =>
          ts.isReturnStatement(st) && st.expression
          && timerDeep(st.expression))) {
        timerNames.add(n.name.text);
      }
      if (ts.isVariableDeclaration(n) && n.initializer
        && (ts.isArrowFunction(n.initializer)
          || ts.isFunctionExpression(n.initializer))
        && (timerDeep(n.initializer.body)
          || (ts.isBlock(n.initializer.body)
            && n.initializer.body.statements.some(st =>
              (ts.isReturnStatement(st) && st.expression
                && timerDeep(st.expression))
              || (ts.isExpressionStatement(st)
                && ts.isYieldExpression(st.expression)
                && st.expression.expression
                && timerDeep(st.expression.expression)))))
        && ts.isIdentifier(n.name)) {
        timerNames.add(n.name.text);
      }
      if (ts.isFunctionDeclaration(n) && n.name && n.body
        && n.body.statements.some(st =>
          ts.isExpressionStatement(st)
          && ts.isYieldExpression(st.expression)
          && st.expression.expression
          && timerDeep(st.expression.expression))) {
        timerNames.add(n.name.text);
      }
      if (ts.isCatchClause(n) && n.variableDeclaration
        && ts.isIdentifier(n.variableDeclaration.name)) {
        timerNames.add(n.variableDeclaration.name.text);
      }
      if (ts.isParameter(n) && ts.isIdentifier(n.name)
        && ['t', 'st', 'timer', 'run', 'execute', 'cb',
          'callback', 'schedule', 'handler'].includes(
          n.name.text)) {
        timerNames.add(n.name.text);
      }
      if (ts.isPropertyAssignment(n) && timerDeep(n.initializer)
        && ts.isIdentifier(n.name)) {
        timerNames.add(n.name.text);
      }
      if (ts.isPropertyDeclaration(n) && n.initializer
        && timerDeep(n.initializer) && ts.isIdentifier(n.name)) {
        timerNames.add(n.name.text);
      }
      if (ts.isBinaryExpression(n)
        && n.operatorToken.kind === ts.SyntaxKind.EqualsToken
        && ts.isArrayLiteralExpression(n.left)
        && timerDeep(n.right)) {
        n.left.elements.forEach(el => {
          if (ts.isIdentifier(el)) timerNames.add(el.text);
        });
      }
      if (ts.isBinaryExpression(n)
        && n.operatorToken.kind === ts.SyntaxKind.EqualsToken
        && ts.isObjectLiteralExpression(n.left)
        && timerDeep(n.right)) {
        n.left.properties.forEach(pr => {
          if (ts.isPropertyAssignment(pr)
            && ts.isIdentifier(pr.initializer)) {
            timerNames.add(pr.initializer.text);
          }
          if (ts.isShorthandPropertyAssignment(pr)) {
            timerNames.add(pr.name.text);
          }
        });
      }
      if (ts.isNamespaceImport(n)) fnNames.add(n.name.text);
      if (ts.isImportClause(n) && n.name) fnNames.add(n.name.text);
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name)
        && n.initializer && (ts.isArrowFunction(n.initializer)
          || ts.isFunctionExpression(n.initializer))) {
        fnNames.add(n.name.text);
      }
      n.forEachChild(collectFn);
    };
    collectFn(sf);
    const visit = (node: ts.Node, parent?: ts.Node,
      grand?: ts.Node, fnDepth = 0,
      ancestors: ts.Node[] = []): void => {
      if (!ok) return;
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
        const spec = node.moduleSpecifier
          && ts.isStringLiteral(node.moduleSpecifier)
          ? node.moduleSpecifier.text : null;
        if (spec !== null && !specOk(spec, file)) { ok = false; return; }
        if (ts.isImportDeclaration(node)
          && node.importClause?.isTypeOnly) return;
        if (ts.isImportDeclaration(node) && !node.importClause
          && !(spec ?? '').endsWith('.css')
          && !(spec && specOk(spec, file))) { ok = false; return; }
      }
      if (ts.isImportEqualsDeclaration(node)) { ok = false; return; }
      if (ts.isCallExpression(node)
        && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        const arg = node.arguments[0];
        if (!arg || !ts.isStringLiteral(arg) || !specOk(arg.text, file)) {
          ok = false; return;
        }
      }
      if (ts.isPropertyAccessExpression(node)
        && ['constructor', 'eval', 'require', 'Function']
          .includes(node.name.text)) {
        ok = false; return;
      }
      if (ts.isBindingElement(node) && node.propertyName
        && ((ts.isIdentifier(node.propertyName)
            && node.propertyName.text === 'constructor')
          || (ts.isStringLiteral(node.propertyName)
            && node.propertyName.text === 'constructor')
          || ts.isComputedPropertyName(node.propertyName))) {
        ok = false; return;
      }
      // No top-level execution in transitive sources: calls,
      // construction (except plain collections), tagged
      // templates, and await outside a function body run at
      // import, before the page guard.
      if (fnDepth === 0 && file !== page[0]) {
        if (ts.isCallExpression(node)
          && node.expression.kind !== ts.SyntaxKind.ImportKeyword
          && !(ts.isIdentifier(node.expression)
            && node.expression.text === 'dynamic')
          // Legit module-level context creation; the value it
          // carries is taint-tracked like any other container.
          && !(ts.isIdentifier(node.expression)
            && reactCreateContext.has(node.expression.text))
          && !(ts.isPropertyAccessExpression(node.expression)
            && node.expression.name.text === 'createContext'
            && ts.isIdentifier(node.expression.expression)
            && reactDefault.has(
              node.expression.expression.text))) {
          ok = false; return;
        }
        if (ts.isNewExpression(node)
          && !(ts.isIdentifier(node.expression)
            && ['Map', 'Set', 'WeakMap', 'WeakSet', 'Date']
              .includes(node.expression.text))) {
          ok = false; return;
        }
        if (ts.isTaggedTemplateExpression(node)
          || ts.isAwaitExpression(node)
          || ts.isClassStaticBlockDeclaration(node)
          || ts.isTemplateExpression(node)
          || ts.isSpreadAssignment(node)
          || ts.isSpreadElement(node)) {
          ok = false; return;
        }
        if (ts.isNewExpression(node)
          && node.arguments?.some(a =>
            !ts.isArrayLiteralExpression(a)
            && !ts.isObjectLiteralExpression(a)
            && !ts.isStringLiteral(a)
            && !ts.isNumericLiteral(a))) {
          ok = false; return;
        }
        if (ts.isPropertyAccessExpression(node)
          && !(node.name.text === 'createContext'
            && ts.isIdentifier(node.expression)
            && reactDefault.has(node.expression.text))
          && !(ts.isIdentifier(node.expression)
            && node.expression.text === 'process')
          && !(ts.isPropertyAccessExpression(node.expression)
            && ts.isIdentifier(node.expression.expression)
            && node.expression.expression.text === 'process')) {
          ok = false; return;
        }
        if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)
          || ts.isJsxSpreadAttribute(node)
          || (ts.isGetAccessorDeclaration(node)
            && parent && ts.isObjectLiteralExpression(parent))
          || ts.isPostfixUnaryExpression(node)
          || (ts.isPrefixUnaryExpression(node)
            && !ts.isNumericLiteral(node.operand)
            && node.operand.kind !== ts.SyntaxKind.TrueKeyword
            && node.operand.kind !== ts.SyntaxKind.FalseKeyword)
          || ts.isJsxFragment(node)
          || ts.isComputedPropertyName(node)
          || (ts.isBinaryExpression(node)
            && node.operatorToken.kind
              !== ts.SyntaxKind.EqualsToken
            && !((ts.isNumericLiteral(node.left)
                || ts.isBinaryExpression(node.left))
              && ts.isNumericLiteral(node.right))
            && !(ts.isStringLiteral(node.left)
              && ts.isStringLiteral(node.right))
            && !((node.operatorToken.kind
                === ts.SyntaxKind.EqualsEqualsEqualsToken
              || node.operatorToken.kind
                === ts.SyntaxKind.ExclamationEqualsEqualsToken)
              && (node.left.kind === ts.SyntaxKind.TrueKeyword
                || node.left.kind === ts.SyntaxKind.FalseKeyword
                || node.left.kind === ts.SyntaxKind.NullKeyword
                || node.right.kind === ts.SyntaxKind.TrueKeyword
                || node.right.kind === ts.SyntaxKind.FalseKeyword
                || node.right.kind === ts.SyntaxKind.NullKeyword
                || (ts.isIdentifier(node.left)
                  && node.left.text === 'undefined')
                || (ts.isIdentifier(node.right)
                  && node.right.text === 'undefined'))))) {
          ok = false; return;
        }
        if (ts.isElementAccessExpression(node)
          || (ts.isPrefixUnaryExpression(node)
            && node.operator === ts.SyntaxKind.PlusToken
            && ts.isIdentifier(node.operand))
          || (ts.isBinaryExpression(node)
            && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
            && (ts.isObjectLiteralExpression(node.left)
              || ts.isArrayLiteralExpression(node.left)))) {
          ok = false; return;
        }
        if (ts.isForStatement(node) || ts.isThrowStatement(node)
          || ts.isForOfStatement(node) || ts.isForInStatement(node)
          || ts.isWhileStatement(node) || ts.isDoStatement(node)
          || ts.isIfStatement(node) || ts.isSwitchStatement(node)
          || ts.isTryStatement(node)) {
          ok = false; return;
        }
        if (ts.isVariableDeclaration(node)
          && (ts.isObjectBindingPattern(node.name)
            || ts.isArrayBindingPattern(node.name))
          && node.initializer
          && !ts.isObjectLiteralExpression(node.initializer)
          && !ts.isArrayLiteralExpression(node.initializer)
          // Legit React destructure: const {createContext,
          // useContext} = React binds only known hook names;
          // their provenance is tracked like the imports.
          && !(ts.isObjectBindingPattern(node.name)
            && ts.isIdentifier(node.initializer)
            && reactDefault.has(node.initializer.text)
            && node.name.elements.every((el) =>
              ts.isBindingElement(el)
              && !el.dotDotDotToken
              && reactHooks[
                el.propertyName && ts.isIdentifier(el.propertyName)
                  ? el.propertyName.text
                  : ts.isIdentifier(el.name) ? el.name.text : '']
              !== undefined))) {
          ok = false; return;
        }
      }
      if (ts.isElementAccessExpression(node)) {
        const arg = node.argumentExpression;
        const folded = ts.isStringLiteral(arg) ? arg.text
          : ts.isTemplateExpression(arg) || ts.isNoSubstitutionTemplateLiteral(arg)
            ? (ts.isNoSubstitutionTemplateLiteral(arg) ? arg.text : null)
          : ts.isBinaryExpression(arg)
            && arg.operatorToken.kind === ts.SyntaxKind.PlusToken
            && ts.isStringLiteral(arg.left)
            && ts.isStringLiteral(arg.right)
            ? arg.left.text + arg.right.text : null;
        if (ts.isTemplateExpression(arg)
          || ts.isArrayLiteralExpression(arg)
          || (ts.isCallExpression(arg)
            && ts.isPropertyAccessExpression(arg.expression)
            && (ts.isStringLiteral(arg.expression.expression)
              || ts.isNoSubstitutionTemplateLiteral(
                arg.expression.expression)
              || ts.isArrayLiteralExpression(
                arg.expression.expression)
              || ['slice', 'substring', 'substr', 'replace', 'join',
                'fromCharCode', 'charAt', 'concat']
                .includes(arg.expression.name.text)))
          || (ts.isBinaryExpression(arg) && folded === null
            && (ts.isStringLiteral(arg.left)
              || ts.isStringLiteral(arg.right)))) {
          ok = false; return;
        }
        const argUnwrap = (e: ts.Expression): ts.Expression =>
          ts.isParenthesizedExpression(e)
          || ts.isNonNullExpression(e)
          || ts.isSatisfiesExpression(e)
          || ts.isTypeAssertionExpression(e)
          || ts.isAsExpression(e)
            ? argUnwrap(e.expression) : e;
        const argInner = argUnwrap(arg);
        if (ts.isNewExpression(argInner)
          || ts.isYieldExpression(argInner)
          || (ts.isBinaryExpression(argInner)
            && argInner.operatorToken.kind
              === ts.SyntaxKind.EqualsToken)
          || ts.isConditionalExpression(argInner)
          || ts.isAwaitExpression(argInner)
          || (ts.isPropertyAccessExpression(argInner)
            && !(['buffer', 'index', 'childAt', 'bufferView',
              'mesh', 'offset'].includes(argInner.name.text)
              && ts.isIdentifier(node.expression)
              && ['buffers', 'nodes', 'children', 'items',
                'materials', 'textures'].includes(
                node.expression.text))
            && !(argInner.name.text === 'type'
              && ts.isAsExpression(arg)
              && ts.isIdentifier(node.expression)
              && ts.isIdentifier(argInner.expression)
              && node.expression.text === argInner.expression.text)
            && !(ts.isAsExpression(arg)
              && arg.type.kind === ts.SyntaxKind.NumberKeyword))
          || ts.isElementAccessExpression(argInner)
          || ts.isObjectLiteralExpression(argInner)
          || ts.isTaggedTemplateExpression(argInner)
          || (ts.isBinaryExpression(argInner)
            && [ts.SyntaxKind.AmpersandAmpersandToken,
              ts.SyntaxKind.BarBarToken,
              ts.SyntaxKind.QuestionQuestionToken,
              ts.SyntaxKind.CommaToken].includes(
              argInner.operatorToken.kind)
            && !(ts.isNumericLiteral(argInner.right)
              && ts.isPropertyAccessExpression(argInner.left)))
          || (ts.isBinaryExpression(argInner)
            && !ts.isNumericLiteral(argInner.left)
            && !ts.isNumericLiteral(argInner.right)
            && argInner.operatorToken.kind
              !== ts.SyntaxKind.AsteriskToken
            && !(ts.isBinaryExpression(argInner.left)
              && argInner.left.operatorToken.kind
                === ts.SyntaxKind.AsteriskToken)
            && !(ts.isIdentifier(argInner.left)
              && ts.isIdentifier(argInner.right)
              && argInner.left.text.length <= 2
              && argInner.right.text.length <= 2
              && ts.isIdentifier(node.expression)
              && ['positions', 'indices', 'out', 'bytes',
                'vertices', 'colors', 'normals', 'uvs'].includes(
                node.expression.text))
            && !(ts.isIdentifier(argInner.left)
              && ts.isIdentifier(argInner.right)
              && /(index|offset|length|count|size)/i.test(
                argInner.left.text + argInner.right.text)))
          || (ts.isCallExpression(argInner)
            && !(ts.isPropertyAccessExpression(argInner.expression)
              && ts.isIdentifier(argInner.expression.expression)
              && argInner.expression.expression.text === 'Math')
            && !(ts.isIdentifier(argInner.expression)
              && ['textureKeyFor', 'keyFor', 'textureIndexFor',
                'imageIndexFor', 'shaderIndexFor'].includes(
                argInner.expression.text)
              && ts.isIdentifier(node.expression)
              && ['textures', 'materials'].includes(
                node.expression.text)))) {
          ok = false; return;
        }
        if (ts.isIdentifier(argInner)) {
          const arg = argInner;
          const unwrap = (e: ts.Expression): ts.Expression =>
            ts.isParenthesizedExpression(e)
            || ts.isNonNullExpression(e)
            || ts.isSatisfiesExpression(e)
            || ts.isTypeAssertionExpression(e)
              ? unwrap(e.expression) : e;
          const base = unwrap(node.expression);
          const dataProps = ['textures', 'material',
            'textureTransforms', 'textureColorSpaces',
            'textureChannels', 'children', 'textureSourceIds',
            'current', 'positions'];
          const baseOk = (ts.isIdentifier(base)
              && !fnNames.has(base.text))
            || (ts.isAsExpression(base)
              && (() => {
                let inner: ts.Expression = unwrap(base.expression);
                while (ts.isAsExpression(inner)) {
                  inner = unwrap(inner.expression);
                }
                return ts.isIdentifier(inner)
                  && !fnNames.has(inner.text);
              })())
            || (ts.isPropertyAccessExpression(base)
              && dataProps.includes(base.name.text))
            || (ts.isStringLiteral(base) && base.text.length > 0
              && arg.text === 'axis');
          if (!baseOk) { ok = false; return; }
        }
        if (folded !== null
          && ['constructor', '__proto__', 'prototype', 'eval', 'Function']
          .includes(folded)) {
          ok = false; return;
        }
      }
      if ((node as { modifiers?: readonly ts.Modifier[] }).modifiers
        ?.some(m => m.kind === ts.SyntaxKind.Decorator)) {
        ok = false; return;
      }
      if (ts.isImportClause(node) && node.name
        && ['dynamic', 'Map', 'Set', 'WeakMap', 'WeakSet', 'Date']
          .includes(node.name.text)
        && !(node.name.text === 'dynamic' && parent
          && ts.isImportDeclaration(parent)
          && ts.isStringLiteral(parent.moduleSpecifier)
          && parent.moduleSpecifier.text === 'next/dynamic')) {
        ok = false; return;
      }
      if (ts.isBindingElement(node) && ts.isIdentifier(node.name)
        && ['dynamic', 'Map', 'Set', 'WeakMap', 'WeakSet', 'Date']
          .includes(node.name.text)) {
        ok = false; return;
      }
      if (ts.isIdentifier(node)
        && ['dynamic', 'Map', 'Set', 'WeakMap', 'WeakSet', 'Date']
          .includes(node.text) && parent
        && ts.isBinaryExpression(parent) && parent.left === node
        && parent.operatorToken.kind >= ts.SyntaxKind.EqualsToken
        && parent.operatorToken.kind
          <= ts.SyntaxKind.CaretEqualsToken) {
        ok = false; return;
      }
      if (ts.isClassExpression(node) && node.name
        && ['dynamic', 'Map', 'Set', 'WeakMap', 'WeakSet', 'Date']
          .includes(node.name.text)) {
        ok = false; return;
      }
      if (ts.isNamespaceImport(node)
        && ['dynamic', 'Map', 'Set', 'WeakMap', 'WeakSet', 'Date']
          .includes(node.name.text)) {
        ok = false; return;
      }
      if ((ts.isMethodDeclaration(node)
          || ts.isGetAccessorDeclaration(node)
          || ts.isSetAccessorDeclaration(node)
          || ts.isPropertyDeclaration(node))
        && node.name && ts.isComputedPropertyName(node.name)) {
        ok = false; return;
      }
      if ((ts.isVariableDeclaration(node)
          || ts.isFunctionDeclaration(node)
          || ts.isClassDeclaration(node))
        && node.name && ts.isIdentifier(node.name)
        && ['dynamic', 'Map', 'Set', 'WeakMap', 'WeakSet', 'Date']
          .includes(node.name.text)) {
        ok = false; return;
      }
      if (ts.isImportSpecifier(node)
        && ['dynamic', 'Map', 'Set', 'WeakMap', 'WeakSet', 'Date']
          .includes(node.name.text)
        ) {
        ok = false; return;
      }
      if (ts.isBindingElement(node) && node.propertyName
        && ['__proto__', 'prototype', 'eval', 'Function',
          'setTimeout', 'setInterval'].includes(
          node.propertyName.getText(sf).replace(/['"]/g, ''))) {
        ok = false; return;
      }
      if (ts.isPropertyAssignment(node)
        && ts.isComputedPropertyName(node.name)
        && ancestors.some(a => ts.isBinaryExpression(a)
          && a.operatorToken.kind === ts.SyntaxKind.EqualsToken
          && ts.isObjectLiteralExpression(a.left))) {
        ok = false; return;
      }
      if (ts.isPropertyAssignment(node)
        && ['eval', 'Function', 'setTimeout', 'setInterval',
          'constructor'].includes(
          node.name.getText(sf).replace(/['"]/g, ''))
        && ancestors.some(a => ts.isBinaryExpression(a)
          && a.operatorToken.kind === ts.SyntaxKind.EqualsToken
          && ts.isObjectLiteralExpression(a.left))) {
        ok = false; return;
      }
      if (ts.isPropertyAssignment(node)
        && node.name.getText(sf).replace(/['"]/g, '')
          === '__proto__' && fnDepth === 0) {
        ok = false; return;
      }
      if (ts.isPropertyAccessExpression(node)
        && ['__proto__', 'prototype'].includes(node.name.text)) {
        ok = false; return;
      }
      if ((ts.isCallExpression(node) || ts.isNewExpression(node))
        && ((ts.isIdentifier(node.expression)
            && extractedNames.has(node.expression.text))
          || (ts.isPropertyAccessExpression(node.expression)
            && ['call', 'apply', 'bind'].includes(
              node.expression.name.text)
            && ts.isIdentifier(node.expression.expression)
            && extractedNames.has(
              node.expression.expression.text)))
        && node.arguments?.length
        && !ts.isArrowFunction(node.arguments[0])
        && !ts.isFunctionExpression(node.arguments[0])
        && !(ts.isIdentifier(node.expression)
          && node.expression.text === 'handler')) {
        ok = false; return;
      }
      if (ts.isTaggedTemplateExpression(node)
        && ts.isIdentifier(node.tag)
        && timerNames.has(node.tag.text)) {
        ok = false; return;
      }
      if (ts.isNewExpression(node)
        && ((ts.isIdentifier(node.expression)
            && timerNames.has(node.expression.text))
          || ts.isElementAccessExpression(node.expression))) {
        ok = false; return;
      }
      if (ts.isBinaryExpression(node)
        && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
        && ts.isElementAccessExpression(node.left)
        && ts.isIdentifier(node.left.argumentExpression)
        && ['q', 'key', 'proto', '__proto__'].includes(
          node.left.argumentExpression.text)) {
        ok = false; return;
      }
      if (ts.isCallExpression(node)
        && ((ts.isIdentifier(node.expression)
            && (['setTimeout', 'setInterval'].includes(
              node.expression.text)
              || timerNames.has(node.expression.text)))
          || ts.isElementAccessExpression(node.expression)
          || (ts.isPropertyAccessExpression(node.expression)
            && ((['setTimeout', 'setInterval', 'eval', 'Function',
              'call', 'bind', 'apply'].includes(
              node.expression.name.text)
              && node.expression.getText(sf).includes('setTimeout'))
              || timerNames.has(node.expression.name.text)
              || (['run', 'execute'].includes(
                node.expression.name.text)
                && node.arguments.length
                && ts.isStringLiteral(node.arguments[0]))
              || (['apply', 'call'].includes(
                node.expression.name.text)
                && ((ts.isIdentifier(node.expression.expression)
                  && timerNames.has(
                    node.expression.expression.text))
                  || (ts.isPropertyAccessExpression(
                    node.expression.expression)
                    && timerNames.has(
                      node.expression.expression.name.text))))))
          || (ts.isParenthesizedExpression(node.expression)
            || ts.isAsExpression(node.expression)
            || ts.isNonNullExpression(node.expression)))
        && node.arguments.length
        && (ts.isStringLiteral(node.arguments[0])
          || ts.isNoSubstitutionTemplateLiteral(node.arguments[0])
          || ts.isTemplateExpression(node.arguments[0]))) {
        ok = false; return;
      }
      if (ts.isIdentifier(node)) {
        const isPropName = parent
          && ((ts.isPropertyAccessExpression(parent)
            && parent.name === node)
            || (ts.isPropertyAssignment(parent) && parent.name === node)
            || ts.isImportSpecifier(parent)
            || ts.isExportSpecifier(parent)
            || ts.isTypeReferenceNode(parent)
            || ((ts.isMethodDeclaration(parent)
              || ts.isMethodSignature(parent)) && parent.name === node)
            || (ts.isBindingElement(parent)
              && (parent.name === node || parent.propertyName === node)));
        if (!isPropName && banned.has(node.text)
          && !(node.text === 'globalThis' && parent
            && ts.isPropertyAccessExpression(parent)
            && parent.name.text === 'crypto')) {
          ok = false; return;
        }
        if (!isPropName && node.text === 'globalThis') {
          const crypto = parent
            && ts.isPropertyAccessExpression(parent)
            && parent.name.text === 'crypto';
          if (!crypto) { ok = false; return; }
        }
        if (!isPropName && node.text === 'process') {
          const envAccess = parent
            && ts.isPropertyAccessExpression(parent)
            && parent.name.text === 'env' ? parent : null;
          const envProp = envAccess && grand
            && ts.isPropertyAccessExpression(grand)
            && grand.expression === envAccess
            && (grand.name.text === 'NODE_ENV'
              || grand.name.text.startsWith('NEXT_PUBLIC_'))
            ? grand : null;
          if (!envProp) { ok = false; return; }
        }
        if (parent && ts.isPropertyAccessExpression(parent)
          && parent.name === node && grand
          && ts.isPropertyAccessExpression(grand)
          && grand.name.text === 'env') {
          // handled by NODE_ENV branch below for mutation
        }
        if (((node.text === 'NODE_ENV'
            || node.text.startsWith('NEXT_PUBLIC_'))
          || node.text === 'crypto') && parent
          && ts.isPropertyAccessExpression(parent)
          && parent.name === node
          && ancestors.some(a =>
            (ts.isBinaryExpression(a)
              && a.operatorToken.kind >= ts.SyntaxKind.EqualsToken
              && a.operatorToken.kind
                <= ts.SyntaxKind.CaretEqualsToken
              && a.left.getStart() <= parent.getStart()
              && parent.getEnd() <= a.left.getEnd())
            || ((ts.isForInStatement(a) || ts.isForOfStatement(a))
              && a.initializer.getStart() <= parent.getStart()
              && parent.getEnd() <= a.initializer.getEnd())
            || (ts.isDeleteExpression(a)
              && a.expression === parent)
            || ts.isPrefixUnaryExpression(a)
            || ts.isPostfixUnaryExpression(a))) {
          ok = false; return;
        }
      }
      const childDepth = fnDepth + (ts.isFunctionDeclaration(node)
        || ts.isFunctionExpression(node) || ts.isArrowFunction(node)
        || ts.isMethodDeclaration(node)
        || ts.isConstructorDeclaration(node)
        || ts.isGetAccessorDeclaration(node)
        || ts.isSetAccessorDeclaration(node) ? 1 : 0);
      node.forEachChild(child => visit(child, node, parent,
        childDepth, [...ancestors, node]));
    };
    // Uniform provenance (taint) pass: timer/eval values are
    // sources; every container, accessor, parameter, return,
    // yield, await, promise, map/set, descriptor, bind, proxy
    // and JSX-prop flow propagates the same label; calling a
    // labelled value with a string (or any eval/Function call)
    // is the sink. Flow-insensitive fixpoint over names and
    // property names, so the shape of the escape does not
    // matter, only where the value came from.
    {
      const TIMER = 1;
      const EVALFN = 2;
      const varTaint = new Map(seed.varTaint);
      const propTaint = new Map(seed.propTaint);
      const fnReturn = new Map(seed.fnReturn);
      const stringVars = new Set<string>();
      const stringValues = new Map<string, string>();
      const blobVars = new Set<string>();
      const dangerVars = new Map<string, number>();
      type PropInfo = { mask: number; value: string | null };
      const varObjectProps = new Map<string,
        Map<string, PropInfo>>();
      let throwTaint = 0;
      const bump = (map: Map<string, number>, key: string,
        mask: number): boolean => {
        if (!mask) return false;
        const next = (map.get(key) ?? 0) | mask;
        if (next === map.get(key)) return false;
        map.set(key, next);
        return true;
      };
      const nameOf = (n: ts.Node | undefined): string | null => {
        if (!n) return null;
        if (ts.isIdentifier(n) || ts.isStringLiteral(n)
          || ts.isNumericLiteral(n)
          || ts.isPrivateIdentifier(n)) return n.text;
        if (ts.isComputedPropertyName(n)
          && ts.isStringLiteral(n.expression)) {
          return n.expression.text;
        }
        return null;
      };
      const foldedString = (e: ts.Node): string | null => {
        if (ts.isStringLiteral(e)
          || ts.isNoSubstitutionTemplateLiteral(e)) return e.text;
        // A const string folds through its name: const
        // html = '<div>hi</div>'; el.innerHTML = html and
        // const tag = 'script'; createElement(tag) decide
        // by the literal, exactly like the inline form.
        if (ts.isIdentifier(e)) {
          return stringValues.get(e.text) ?? null;
        }
        if (ts.isBinaryExpression(e)
          && e.operatorToken.kind === ts.SyntaxKind.PlusToken) {
          const l = foldedString(e.left);
          const r = foldedString(e.right);
          return l !== null && r !== null ? l + r : null;
        }
        // Template expressions fold exactly like concat:
        // `${'javascript'}:x`, `scr${'ipt'}` and a const
        // scheme/tag name inside a template decide by the
        // literal they build, in href and createElement
        // alike. A span that does not fold stays unknown.
        if (ts.isTemplateExpression(e)) {
          let out = e.head.text;
          for (const span of e.templateSpans) {
            const part = foldedString(span.expression);
            if (part === null) return null;
            out += part + span.literal.text;
          }
          return out;
        }
        if (ts.isParenthesizedExpression(e)
          || ts.isAsExpression(e)
          || ts.isNonNullExpression(e)
          || ts.isSatisfiesExpression(e)
          || ts.isTypeAssertionExpression(e)) {
          return foldedString(e.expression);
        }
        // props.href / props['href'] folds through the
        // recorded object props (declared below; read at
        // call time, after the collect fixpoint fills it).
        if (ts.isPropertyAccessExpression(e)
            && ts.isIdentifier(e.expression)) {
          return varObjectProps.get(e.expression.text)
            ?.get(e.name.text)?.value ?? null;
        }
        if (ts.isElementAccessExpression(e)
            && ts.isIdentifier(e.expression)) {
          const key = foldedString(e.argumentExpression);
          return key ? (varObjectProps.get(e.expression.text)
            ?.get(key)?.value ?? null) : null;
        }
        // A conditional/logical string folds to its branch
        // when the condition is literal, to the shared
        // value when branches agree, and to a dangerous
        // branch when one side is a code-from-string
        // literal (that branch is reachable code).
        if (ts.isConditionalExpression(e)
            || (ts.isBinaryExpression(e)
              && [ts.SyntaxKind.BarBarToken,
                ts.SyntaxKind.AmpersandAmpersandToken,
                ts.SyntaxKind.QuestionQuestionToken].includes(
                e.operatorToken.kind))) {
          const [a, b] = ts.isConditionalExpression(e)
            ? [e.whenTrue, e.whenFalse] : [e.left, e.right];
          if (ts.isConditionalExpression(e)
              && e.condition.kind === ts.SyntaxKind.TrueKeyword) {
            return foldedString(a);
          }
          if (ts.isConditionalExpression(e)
              && e.condition.kind
                === ts.SyntaxKind.FalseKeyword) {
            return foldedString(b);
          }
          const l = foldedString(a);
          const r = foldedString(b);
          if (l !== null && l === r) return l;
          const danger = (v: string | null): boolean =>
            v !== null && (/^\s*(?:javascript:|data:text\/html)/i
              .test(v) || v.toLowerCase() === 'script');
          if (danger(l)) return l;
          if (danger(r)) return r;
          return null;
        }
        return null;
      };
      const unwrapExpr = (e: ts.Expression): ts.Expression =>
        ts.isParenthesizedExpression(e) || ts.isAsExpression(e)
        || ts.isNonNullExpression(e)
        || ts.isSatisfiesExpression(e)
        || ts.isTypeAssertionExpression(e)
          ? unwrapExpr(e.expression) : e;
      const dangerMask = (word: string | null): number =>
        word === 'setTimeout' || word === 'setInterval' ? TIMER
          : word === 'eval' || word === 'Function'
            || word === 'constructor' ? EVALFN : 0;
      const returnTaint = (fn: ts.Node): number => {
        let mask = 0;
        const body = (fn as { body?: ts.Node }).body;
        if (!body) return 0;
        if (!ts.isBlock(body)) return taintOf(body);
        const walk = (n: ts.Node): void => {
          if (n !== body && (ts.isFunctionDeclaration(n)
            || ts.isFunctionExpression(n) || ts.isArrowFunction(n)
            || ts.isMethodDeclaration(n)
            || ts.isGetAccessorDeclaration(n)
            || ts.isSetAccessorDeclaration(n)
            || ts.isConstructorDeclaration(n))) return;
          if ((ts.isReturnStatement(n)
            || ts.isYieldExpression(n)) && n.expression) {
            mask |= taintOf(n.expression);
          }
          n.forEachChild(walk);
        };
        walk(body);
        return mask;
      };
      const taintOf = (e: ts.Node | undefined): number => {
        if (!e) return 0;
        if (ts.isIdentifier(e)) {
          return dangerMask(e.text) || (varTaint.get(e.text) ?? 0);
        }
        if (ts.isPropertyAccessExpression(e)) {
          return dangerMask(e.name.text)
            | (propTaint.get(e.name.text) ?? 0)
            | taintOf(e.expression);
        }
        if (ts.isElementAccessExpression(e)) {
          const word = foldedString(e.argumentExpression)
            ?? (ts.isIdentifier(e.argumentExpression)
              ? [...dangerVars.entries()].find(
                ([k]) => k === (e.argumentExpression as ts.Identifier).text)?.[0] ?? null
              : null);
          const viaVar = ts.isIdentifier(e.argumentExpression)
            ? (dangerVars.get(e.argumentExpression.text) ?? 0) : 0;
          return dangerMask(word) | viaVar
            | (word ? (propTaint.get(word) ?? 0) : 0)
            | taintOf(e.expression);
        }
        if (ts.isCallExpression(e) || ts.isNewExpression(e)) {
          let mask = 0;
          const callee = e.expression;
          if (callee.kind === ts.SyntaxKind.ImportKeyword) {
            const spec = e.arguments?.[0]
              ? foldedString(e.arguments[0]) : null;
            return spec ? (seed.dynamic.get(spec) ?? 0) : 0;
          }
          const hookName = ts.isIdentifier(callee) ? callee.text
            : ts.isPropertyAccessExpression(callee)
              ? callee.name.text : null;
          // React provenance: useState/useMemo invoke the
          // initializer/factory and hold its result, so a
          // timer returned from it labels the state value.
          const hookOrig = reactAliasOf(callee)
            ?? (hookName === 'useState' || hookName === 'useMemo'
              || hookName === 'useCallback'
              || hookName === 'createContext'
              || hookName === 'useContext' ? hookName : null);
          if ((hookOrig === 'useState' || hookOrig === 'useMemo'
              || hookOrig === 'createContext')
            && e.arguments?.[0]
            && (ts.isArrowFunction(e.arguments[0])
              || ts.isFunctionExpression(e.arguments[0]))) {
            mask |= returnTaint(e.arguments[0]);
          }
          if (ts.isIdentifier(callee)) {
            mask |= fnReturn.get(callee.text) ?? 0;
          } else if (ts.isPropertyAccessExpression(callee)) {
            mask |= fnReturn.get(callee.name.text) ?? 0;
            mask |= taintOf(callee.expression);
          } else if (ts.isArrowFunction(callee)
            || ts.isFunctionExpression(callee)) {
            mask |= returnTaint(callee);
          } else {
            mask |= taintOf(callee);
          }
          for (const arg of e.arguments ?? []) mask |= taintOf(arg);
          if (ts.isPropertyAccessExpression(callee)
            && callee.name.text === 'getOwnPropertyDescriptor'
            && e.arguments?.[1]) {
            const key = foldedString(e.arguments[1]);
            if (key) mask |= propTaint.get(key) ?? 0;
          }
          if (ts.isPropertyAccessExpression(callee)
            && callee.name.text === 'get' && e.arguments?.[1]) {
            const key = foldedString(e.arguments[1]);
            if (key) mask |= propTaint.get(key) ?? 0;
          }
          return mask;
        }
        if (ts.isObjectLiteralExpression(e)) {
          let mask = 0;
          for (const pr of e.properties) {
            if (ts.isPropertyAssignment(pr)) {
              mask |= taintOf(pr.initializer);
              const key = nameOf(pr.name);
              if ((key === 'get' || key === 'value')
                && (ts.isArrowFunction(pr.initializer)
                  || ts.isFunctionExpression(pr.initializer))) {
                mask |= returnTaint(pr.initializer);
              }
            } else if (ts.isGetAccessorDeclaration(pr)
              || ts.isMethodDeclaration(pr)) {
              mask |= returnTaint(pr);
            } else if (ts.isSpreadAssignment(pr)) {
              mask |= taintOf(pr.expression);
            } else if (ts.isShorthandPropertyAssignment(pr)) {
              mask |= taintOf(pr.name);
            }
          }
          return mask;
        }
        if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)
          || ts.isClassExpression(e)
          || ts.isStringLiteral(e) || ts.isNumericLiteral(e)
          || ts.isNoSubstitutionTemplateLiteral(e)
          || ts.isTemplateExpression(e)) return 0;
        let mask = 0;
        e.forEachChild((child) => { mask |= taintOf(child); });
        return mask;
      };
      const bindNames = (name: ts.BindingName, mask: number,
        fromProps: boolean): boolean => {
        let changed = false;
        if (ts.isIdentifier(name)) {
          return bump(varTaint, name.text, mask);
        }
        for (const el of name.elements) {
          if (!ts.isBindingElement(el)) continue;
          let elMask = mask | taintOf(el.initializer);
          const prop = nameOf(el.propertyName)
            ?? (ts.isIdentifier(el.name) ? el.name.text : null);
          if (fromProps && prop) {
            elMask |= propTaint.get(prop) ?? 0;
          }
          changed = bindNames(el.name, elMask, fromProps) || changed;
        }
        return changed;
      };
      // Function registry for parameter binding at call sites.
      const fnParams = new Map<string,
        readonly ts.ParameterDeclaration[]>();
      const collectFns = (n: ts.Node): void => {
        if (ts.isFunctionDeclaration(n) && n.name) {
          fnParams.set(n.name.text, n.parameters);
        }
        if (ts.isMethodDeclaration(n) && n.name) {
          const key = nameOf(n.name);
          if (key) fnParams.set(key, n.parameters);
        }
        if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name)
          && n.initializer && (ts.isArrowFunction(n.initializer)
            || ts.isFunctionExpression(n.initializer))) {
          fnParams.set(n.name.text, n.initializer.parameters);
        }
        if ((ts.isPropertyAssignment(n)
          || ts.isPropertyDeclaration(n)) && n.initializer
          && (ts.isArrowFunction(n.initializer)
            || ts.isFunctionExpression(n.initializer))) {
          const key = nameOf(n.name);
          if (key) fnParams.set(key, n.initializer.parameters);
        }
        n.forEachChild(collectFns);
      };
      collectFns(sf);
      const bindParams = (
        params: readonly ts.ParameterDeclaration[],
        args: readonly ts.Expression[]): boolean => {
        let changed = false;
        const flat: ts.Expression[] = [];
        for (const arg of args) {
          if (ts.isSpreadElement(arg)
            && ts.isArrayLiteralExpression(arg.expression)) {
            flat.push(...arg.expression.elements);
          } else flat.push(arg);
        }
        params.forEach((param, i) => {
          const arg = flat[i];
          let mask = taintOf(param.initializer);
          if (arg) {
            mask |= ts.isSpreadElement(arg)
              ? taintOf(arg.expression) : taintOf(arg);
          }
          if (param.dotDotDotToken) {
            for (const rest of flat.slice(i)) mask |= taintOf(rest);
          }
          changed = bindNames(param.name, mask, true) || changed;
          // Destructured param: {cb} from {cb: timer} or a
          // JSX prop of the same name (propTaint via bindNames).
          if (arg && ts.isObjectLiteralExpression(arg)
            && !ts.isIdentifier(param.name)) {
            for (const el of param.name.elements) {
              if (!ts.isBindingElement(el)) continue;
              const prop = nameOf(el.propertyName)
                ?? (ts.isIdentifier(el.name) ? el.name.text : null);
              const hit = arg.properties.find((pr) =>
                nameOf(pr.name) === prop);
              if (hit && ts.isPropertyAssignment(hit)) {
                changed = bindNames(el.name,
                  taintOf(hit.initializer), true) || changed;
              }
            }
          }
        });
        return changed;
      };
      // Context provenance: a context variable carries the
      // label of every Provider value written into it
      // (<Ctx.Provider value={setTimeout}>, spread value,
      // aliased Provider/context alike), exactly like the
      // createContext default. useContext(Ctx) then reads
      // that label through the ordinary argument flow, and
      // a Consumer render prop binds it to its parameter.
      // A legit Provider value (a function, an object of
      // functions) carries no label and stays DEV-ONLY.
      const contextVars = new Set<string>();
      const providerAliases = new Map<string, string>();
      const consumerAliases = new Map<string, string>();
      // Object-props provenance: const props = {href: ...}
      // / {value: setTimeout} keeps each property's folded
      // string and label, so a JSX spread ({...props},
      // {...{href: 'javascript:...'}}) decides by the
      // property it actually spreads, never by name alone.
      const mergeProps = (dst: Map<string, PropInfo>,
        src: Map<string, PropInfo>): boolean => {
        let changed = false;
        for (const [key, info] of src) {
          const prev = dst.get(key);
          // Conflicting folded values (conditional props):
          // a dangerous branch wins, it is reachable code.
          const danger = (v: string | null | undefined):
            boolean => v != null
            && (/^\s*(?:javascript:|data:text\/html)/i.test(v)
              || v.toLowerCase() === 'script');
          const next = {
            mask: (prev?.mask ?? 0) | info.mask,
            value: danger(info.value) ? info.value
              : danger(prev?.value) ? prev!.value
              : info.value ?? prev?.value ?? null,
          };
          if (!prev || prev.mask !== next.mask
              || prev.value !== next.value) {
            dst.set(key, next);
            changed = true;
          }
        }
        return changed;
      };
      const resolveObjectProps = (e: ts.Expression | undefined,
        depth = 0): Map<string, PropInfo> | null => {
        if (!e || depth > 8) return null;
        const inner = unwrapExpr(e);
        if (ts.isIdentifier(inner)) {
          const hit = varObjectProps.get(inner.text);
          return hit ? new Map(hit) : null;
        }
        if (ts.isConditionalExpression(inner)) {
          const out = new Map<string, PropInfo>();
          const a = resolveObjectProps(inner.whenTrue, depth + 1);
          const b = resolveObjectProps(inner.whenFalse, depth + 1);
          if (a) mergeProps(out, a);
          if (b) mergeProps(out, b);
          return out.size ? out : null;
        }
        if (ts.isBinaryExpression(inner)
          && [ts.SyntaxKind.AmpersandAmpersandToken,
            ts.SyntaxKind.BarBarToken,
            ts.SyntaxKind.QuestionQuestionToken].includes(
            inner.operatorToken.kind)) {
          const out = new Map<string, PropInfo>();
          const a = resolveObjectProps(inner.left, depth + 1);
          const b = resolveObjectProps(inner.right, depth + 1);
          if (a) mergeProps(out, a);
          if (b) mergeProps(out, b);
          return out.size ? out : null;
        }
        if (ts.isCallExpression(inner)
          && ts.isPropertyAccessExpression(inner.expression)
          && inner.expression.name.text === 'assign') {
          const out = new Map<string, PropInfo>();
          for (const arg of inner.arguments) {
            const part = resolveObjectProps(arg, depth + 1);
            if (part) mergeProps(out, part);
          }
          return out.size ? out : null;
        }
        if (!ts.isObjectLiteralExpression(inner)) return null;
        const out = new Map<string, PropInfo>();
        for (const pr of inner.properties) {
          if (ts.isSpreadAssignment(pr)) {
            const part = resolveObjectProps(pr.expression,
              depth + 1);
            if (part) mergeProps(out, part);
            continue;
          }
          const key = nameOf(pr.name);
          if (!key) continue;
          if (ts.isPropertyAssignment(pr)) {
            mergeProps(out, new Map([[key, {
              mask: taintOf(pr.initializer),
              value: foldedString(pr.initializer),
            }]]));
          } else if (ts.isShorthandPropertyAssignment(pr)) {
            mergeProps(out, new Map([[key, {
              mask: taintOf(pr.name),
              value: foldedString(pr.name),
            }]]));
          } else if (ts.isGetAccessorDeclaration(pr)
              || ts.isMethodDeclaration(pr)) {
            let value: string | null = null;
            const body = pr.body;
            if (body) {
              for (const st of body.statements) {
                if (ts.isReturnStatement(st) && st.expression) {
                  value = foldedString(st.expression) ?? value;
                }
              }
            }
            mergeProps(out, new Map([[key, {
              mask: returnTaint(pr), value,
            }]]));
          }
        }
        return out;
      };
      const recordObjectProps = (name: string,
        e: ts.Expression | undefined): boolean => {
        const props = resolveObjectProps(e);
        if (!props || !props.size) return false;
        let dst = varObjectProps.get(name);
        if (!dst) {
          dst = new Map();
          varObjectProps.set(name, dst);
        }
        return mergeProps(dst, props);
      };
      // Which context a JSX tag writes/reads, if any:
      // Ctx.Provider, ns.Ctx.Provider, an aliased Provider,
      // or the context itself as Provider (React 19).
      const jsxContextOf = (tag: ts.JsxTagNameExpression):
        { ctx: string; kind: 'provider' | 'consumer';
          viaProp: boolean } | null => {
        if (ts.isIdentifier(tag)) {
          const p = providerAliases.get(tag.text);
          if (p) return { ctx: p, kind: 'provider',
            viaProp: false };
          const c = consumerAliases.get(tag.text);
          if (c) return { ctx: c, kind: 'consumer',
            viaProp: false };
          if (contextVars.has(tag.text)) {
            return { ctx: tag.text, kind: 'provider',
              viaProp: false };
          }
          return null;
        }
        if (ts.isPropertyAccessExpression(tag)
          && (tag.name.text === 'Provider'
            || tag.name.text === 'Consumer')) {
          const kind = tag.name.text === 'Provider'
            ? 'provider' as const : 'consumer' as const;
          if (ts.isIdentifier(tag.expression)) {
            return { ctx: tag.expression.text, kind,
              viaProp: false };
          }
          if (ts.isPropertyAccessExpression(tag.expression)) {
            return { ctx: tag.expression.name.text, kind,
              viaProp: true };
          }
        }
        return null;
      };
      const jsxValueMask = (
        attrs: ts.JsxAttributes): number => {
        let mask = 0;
        for (const attr of attrs.properties) {
          if (ts.isJsxAttribute(attr)
            && ts.isIdentifier(attr.name)
            && attr.name.text === 'value'
            && attr.initializer
            && ts.isJsxExpression(attr.initializer)
            && attr.initializer.expression) {
            mask |= taintOf(attr.initializer.expression);
          } else if (ts.isJsxSpreadAttribute(attr)) {
            const props = resolveObjectProps(attr.expression);
            mask |= props?.get('value')?.mask ?? 0;
          }
        }
        return mask;
      };
      const collectPass = (): boolean => {
        let changed = false;
        const walk = (n: ts.Node, parent?: ts.Node): void => {
          if (ts.isVariableDeclaration(n)) {
            const mask = taintOf(n.initializer);
            changed = bindNames(n.name, mask, true) || changed;
            if (n.initializer) {
              const init = unwrapExpr(n.initializer);
              if (ts.isIdentifier(n.name)) {
                changed = recordObjectProps(n.name.text,
                  n.initializer) || changed;
                const isCreateContext = ts.isCallExpression(init)
                  && (reactAliasOf(init.expression)
                    === 'createContext'
                    || (ts.isPropertyAccessExpression(
                          init.expression)
                      && init.expression.name.text
                        === 'createContext')
                    || (ts.isIdentifier(init.expression)
                      && init.expression.text
                        === 'createContext'));
                if (isCreateContext
                    && !contextVars.has(n.name.text)) {
                  contextVars.add(n.name.text);
                  changed = true;
                }
                if (ts.isIdentifier(init)
                    && contextVars.has(init.text)) {
                  if (!contextVars.has(n.name.text)) {
                    contextVars.add(n.name.text);
                    changed = true;
                  }
                  // Aliased context shares provenance both
                  // ways: a Provider through either name
                  // labels consumers of the other.
                  changed = bump(varTaint, init.text,
                    varTaint.get(n.name.text) ?? 0) || changed;
                  changed = bump(varTaint, n.name.text,
                    varTaint.get(init.text) ?? 0) || changed;
                }
                if (ts.isPropertyAccessExpression(init)
                    && ts.isIdentifier(init.expression)
                    && (init.name.text === 'Provider'
                      || init.name.text === 'Consumer')) {
                  const aliases = init.name.text === 'Provider'
                    ? providerAliases : consumerAliases;
                  if (aliases.get(n.name.text)
                      !== init.expression.text) {
                    aliases.set(n.name.text,
                      init.expression.text);
                    changed = true;
                  }
                }
                // const href = props.href / props['href']:
                // the folded string follows the property.
                const propKey = ts.isPropertyAccessExpression(init)
                  && ts.isIdentifier(init.expression)
                  ? init.name.text
                  : ts.isElementAccessExpression(init)
                    && ts.isIdentifier(init.expression)
                    ? foldedString(init.argumentExpression)
                    : null;
                const propBase = (ts.isPropertyAccessExpression(init)
                    || ts.isElementAccessExpression(init))
                  && ts.isIdentifier(init.expression)
                  ? init.expression.text : null;
                if (propKey && propBase) {
                  const info = varObjectProps.get(propBase)
                    ?.get(propKey);
                  if (info?.value != null
                      && stringValues.get(n.name.text)
                        !== info.value) {
                    stringValues.set(n.name.text, info.value);
                    stringVars.add(n.name.text);
                    changed = true;
                  }
                }
              } else if (ts.isObjectBindingPattern(n.name)) {
                const props = resolveObjectProps(n.initializer);
                for (const el of n.name.elements) {
                  if (!ts.isBindingElement(el)) continue;
                  const prop = nameOf(el.propertyName)
                    ?? (ts.isIdentifier(el.name)
                      ? el.name.text : null);
                  if (!prop || !ts.isIdentifier(el.name)) {
                    continue;
                  }
                  if ((prop === 'Provider'
                        || prop === 'Consumer')
                      && ts.isIdentifier(init)) {
                    const aliases = prop === 'Provider'
                      ? providerAliases : consumerAliases;
                    if (aliases.get(el.name.text) !== init.text) {
                      aliases.set(el.name.text, init.text);
                      changed = true;
                    }
                  }
                  const info = props?.get(prop);
                  if (info) {
                    changed = bump(varTaint, el.name.text,
                      info.mask) || changed;
                    if (info.value != null
                        && stringValues.get(el.name.text)
                          !== info.value) {
                      stringValues.set(el.name.text, info.value);
                      stringVars.add(el.name.text);
                      changed = true;
                    }
                  }
                }
              }
            }
            if (ts.isIdentifier(n.name) && n.initializer) {
              if (ts.isArrowFunction(n.initializer)
                || ts.isFunctionExpression(n.initializer)) {
                changed = bump(fnReturn, n.name.text,
                  returnTaint(n.initializer)) || changed;
              }
              if (ts.isCallExpression(n.initializer)
                && n.initializer.arguments[0]
                && (ts.isArrowFunction(n.initializer.arguments[0])
                  || ts.isFunctionExpression(
                    n.initializer.arguments[0]))) {
                const callee = n.initializer.expression;
                const hook = ts.isIdentifier(callee) ? callee.text
                  : ts.isPropertyAccessExpression(callee)
                    ? callee.name.text : null;
                if (hook === 'useCallback'
                    || (ts.isIdentifier(callee)
                      && reactHooks.useCallback.has(callee.text))) {
                  changed = bump(fnReturn, n.name.text,
                    returnTaint(n.initializer.arguments[0]))
                    || changed;
                }
              }
              const folded = foldedString(n.initializer);
              if (folded !== null) {
                if (!stringVars.has(n.name.text)) {
                  stringVars.add(n.name.text);
                  changed = true;
                }
                if (stringValues.get(n.name.text) !== folded) {
                  stringValues.set(n.name.text, folded);
                  changed = true;
                }
                const dm = dangerMask(folded);
                if (dm) {
                  changed = bump(dangerVars, n.name.text, dm)
                    || changed;
                }
              }
              const isBlobUrl = (e: ts.Node): boolean =>
                (ts.isCallExpression(e)
                  && ts.isPropertyAccessExpression(e.expression)
                  && e.expression.name.text === 'createObjectURL')
                || (ts.isIdentifier(e) && blobVars.has(e.text));
              if (isBlobUrl(n.initializer)
                  && !blobVars.has(n.name.text)) {
                blobVars.add(n.name.text);
                changed = true;
              }
            }
          }
          if (ts.isFunctionDeclaration(n) && n.name) {
            changed = bump(fnReturn, n.name.text,
              returnTaint(n)) || changed;
          }
          if (ts.isParameter(n)) {
            changed = bindNames(n.name,
              taintOf(n.initializer), true) || changed;
          }
          if ((ts.isMethodDeclaration(n)
            || ts.isGetAccessorDeclaration(n)
            || ts.isConstructorDeclaration(n)) && n.name) {
            const key = nameOf(n.name);
            if (key) {
              changed = bump(propTaint, key, returnTaint(n))
                || changed;
              changed = bump(fnReturn, key, returnTaint(n))
                || changed;
            }
          }
          if (ts.isSetAccessorDeclaration(n) && n.parameters[0]) {
            // Setter body stores its parameter (this.qq = v in
            // a setter for qq): the property takes the label of
            // anything assigned through it below.
            changed = bindNames(n.parameters[0].name,
              propTaint.get(nameOf(n.name) ?? '') ?? 0, true)
              || changed;
          }
          if ((ts.isPropertyAssignment(n)
            || ts.isPropertyDeclaration(n)
            || ts.isShorthandPropertyAssignment(n)) && n.name) {
            const key = nameOf(n.name);
            const init = ts.isShorthandPropertyAssignment(n)
              ? n.name : n.initializer;
            if (key && init) {
              changed = bump(propTaint, key, taintOf(init))
                || changed;
              if (ts.isArrowFunction(init)
                || ts.isFunctionExpression(init)) {
                changed = bump(fnReturn, key, returnTaint(init))
                  || changed;
              }
            }
          }
          if (ts.isArrayLiteralExpression(n)
            && n.elements.length >= 2) {
            const key = foldedString(n.elements[0]);
            if (key) {
              changed = bump(propTaint, key,
                taintOf(n.elements[1])) || changed;
            }
          }
          if (ts.isBinaryExpression(n)
            && n.operatorToken.kind >= ts.SyntaxKind.EqualsToken
            && n.operatorToken.kind
              <= ts.SyntaxKind.CaretEqualsToken) {
            const mask = taintOf(n.right);
            if (ts.isIdentifier(n.left)) {
              changed = bump(varTaint, n.left.text, mask)
                || changed;
              changed = recordObjectProps(n.left.text, n.right)
                || changed;
              const folded = foldedString(n.right);
              if (folded !== null) {
                stringVars.add(n.left.text);
                stringValues.set(n.left.text, folded);
                const dm = dangerMask(folded);
                if (dm) {
                  changed = bump(dangerVars, n.left.text, dm)
                    || changed;
                }
              }
              if ((ts.isCallExpression(n.right)
                    && ts.isPropertyAccessExpression(
                      n.right.expression)
                    && n.right.expression.name.text
                      === 'createObjectURL')
                  || (ts.isIdentifier(n.right)
                    && blobVars.has(n.right.text))) {
                blobVars.add(n.left.text);
              }
            } else if (ts.isPropertyAccessExpression(n.left)) {
              changed = bump(propTaint, n.left.name.text, mask)
                || changed;
              if (ts.isIdentifier(n.left.expression)) {
                changed = bump(varTaint, n.left.expression.text,
                  mask) || changed;
                let dst = varObjectProps.get(
                  n.left.expression.text);
                if (!dst) {
                  dst = new Map();
                  varObjectProps.set(n.left.expression.text, dst);
                }
                changed = mergeProps(dst, new Map([[
                  n.left.name.text,
                  { mask, value: foldedString(n.right) },
                ]])) || changed;
              }
            } else if (ts.isElementAccessExpression(n.left)) {
              const key = foldedString(n.left.argumentExpression);
              if (key) {
                changed = bump(propTaint, key, mask) || changed;
              }
            } else if (ts.isObjectLiteralExpression(n.left)
              || ts.isArrayLiteralExpression(n.left)) {
              const bindPattern = (pat: ts.Node): void => {
                if (ts.isIdentifier(pat)) {
                  changed = bump(varTaint, pat.text, mask)
                    || changed;
                } else if (ts.isPropertyAssignment(pat)) {
                  const prop = nameOf(pat.name);
                  const extra = prop
                    ? (propTaint.get(prop) ?? 0) : 0;
                  if (ts.isIdentifier(pat.initializer)) {
                    changed = bump(varTaint, pat.initializer.text,
                      mask | extra) || changed;
                  } else bindPattern(pat.initializer);
                } else if (ts.isShorthandPropertyAssignment(pat)) {
                  changed = bump(varTaint, pat.name.text,
                    mask | (propTaint.get(pat.name.text) ?? 0))
                    || changed;
                } else pat.forEachChild(bindPattern);
              };
              bindPattern(n.left);
            }
          }
          if (ts.isForOfStatement(n) || ts.isForInStatement(n)) {
            const mask = taintOf(n.expression);
            const bindInit = (node: ts.Node): void => {
              if (ts.isIdentifier(node)) {
                changed = bump(varTaint, node.text, mask)
                  || changed;
              } else node.forEachChild(bindInit);
            };
            bindInit(n.initializer);
          }
          if (ts.isThrowStatement(n)) {
            const mask = taintOf(n.expression);
            if (mask & ~throwTaint) {
              throwTaint |= mask;
              changed = true;
            }
          }
          if (ts.isCatchClause(n) && n.variableDeclaration) {
            changed = bindNames(n.variableDeclaration.name,
              throwTaint, true) || changed;
          }
          if (ts.isJsxAttribute(n) && n.initializer
            && ts.isJsxExpression(n.initializer)
            && n.initializer.expression) {
            changed = bump(propTaint, n.name.text,
              taintOf(n.initializer.expression)) || changed;
          }
          // Provider writes its value label into the
          // context; Consumer's render prop reads it.
          if (ts.isJsxOpeningElement(n)
              || ts.isJsxSelfClosingElement(n)) {
            const hit = jsxContextOf(n.tagName);
            if (hit && hit.kind === 'provider') {
              const mask = jsxValueMask(n.attributes);
              changed = bump(hit.viaProp ? propTaint : varTaint,
                hit.ctx, mask) || changed;
            }
          }
          if (ts.isJsxExpression(n) && n.expression && parent
              && ts.isJsxElement(parent)) {
            const hit = jsxContextOf(
              parent.openingElement.tagName);
            if (hit && hit.kind === 'consumer'
                && (ts.isArrowFunction(n.expression)
                  || ts.isFunctionExpression(n.expression))) {
              const mask = hit.viaProp
                ? (propTaint.get(hit.ctx) ?? 0)
                : (varTaint.get(hit.ctx) ?? 0);
              for (const param of n.expression.parameters) {
                changed = bindNames(param.name, mask, true)
                  || changed;
              }
            }
          }
          // JSX children are the children prop:
          // <Child>{setTimeout}</Child> labels children.
          if (ts.isJsxExpression(n) && n.expression && parent
            && (ts.isJsxElement(parent)
              || ts.isJsxFragment(parent))) {
            changed = bump(propTaint, 'children',
              taintOf(n.expression)) || changed;
          }
          if (ts.isJsxSpreadAttribute(n)) {
            const props = resolveObjectProps(n.expression);
            if (props) {
              for (const [key, info] of props) {
                changed = bump(propTaint, key, info.mask)
                  || changed;
              }
            }
          }
          if (ts.isCallExpression(n)) {
            const callee = n.expression;
            const calleeName = ts.isIdentifier(callee)
              ? callee.text
              : ts.isPropertyAccessExpression(callee)
                ? callee.name.text : null;
            if (calleeName && fnParams.has(calleeName)) {
              changed = bindParams(fnParams.get(calleeName)!,
                n.arguments) || changed;
            }
            if (ts.isArrowFunction(callee)
              || ts.isFunctionExpression(callee)) {
              changed = bindParams(callee.parameters,
                n.arguments) || changed;
            }
            if (ts.isPropertyAccessExpression(callee)) {
              const method = callee.name.text;
              const receiverMask = taintOf(callee.expression);
              // Container mutation: m.set(k, timer), arr.push.
              if (['set', 'add', 'push', 'unshift'].includes(method)
                && ts.isIdentifier(callee.expression)) {
                let mask = 0;
                for (const arg of n.arguments) mask |= taintOf(arg);
                changed = bump(varTaint, callee.expression.text,
                  mask) || changed;
              }
              // Callback receives the labelled value:
              // promise.then(f => f('x')), list.map, etc.
              if (receiverMask && n.arguments[0]
                && (ts.isArrowFunction(n.arguments[0])
                  || ts.isFunctionExpression(n.arguments[0]))) {
                for (const param of n.arguments[0].parameters) {
                  changed = bindNames(param.name, receiverMask,
                    true) || changed;
                }
              }
              // defineProperty(o, 'qq', {value/get: timer}).
              if (method === 'defineProperty'
                && n.arguments.length >= 3) {
                const key = foldedString(n.arguments[1]);
                if (key) {
                  changed = bump(propTaint, key,
                    taintOf(n.arguments[2])) || changed;
                }
              }
              if (method === 'defineProperties'
                && n.arguments[1]
                && ts.isObjectLiteralExpression(n.arguments[1])) {
                for (const pr of n.arguments[1].properties) {
                  const key = nameOf(pr.name);
                  if (key && ts.isPropertyAssignment(pr)) {
                    changed = bump(propTaint, key,
                      taintOf(pr.initializer)) || changed;
                  }
                }
              }
              if (method === 'assign') {
                for (const arg of n.arguments.slice(1)) {
                  if (ts.isObjectLiteralExpression(arg)) {
                    for (const pr of arg.properties) {
                      const key = nameOf(pr.name);
                      if (key && ts.isPropertyAssignment(pr)) {
                        changed = bump(propTaint, key,
                          taintOf(pr.initializer)) || changed;
                      }
                    }
                  }
                }
              }
            }
          }
          n.forEachChild((child) => walk(child, n));
        };
        walk(sf);
        return changed;
      };
      for (let pass = 0; pass < 12 && collectPass(); pass++) {
        // fixpoint
      }
      const stringish = (e: ts.Expression | undefined): boolean => {
        if (!e) return false;
        if (foldedString(e) !== null
          || ts.isTemplateExpression(e)) return true;
        if (ts.isIdentifier(e)) return stringVars.has(e.text);
        if (ts.isBinaryExpression(e)) {
          return stringish(e.left) || stringish(e.right);
        }
        if (ts.isConditionalExpression(e)) {
          return stringish(e.whenTrue) || stringish(e.whenFalse);
        }
        if (ts.isCallExpression(e)) {
          const callee = e.expression;
          const name = ts.isIdentifier(callee) ? callee.text
            : ts.isPropertyAccessExpression(callee)
              ? callee.name.text : '';
          return ['atob', 'decodeURIComponent', 'decodeURI',
            'fromCharCode', 'join', 'concat', 'slice',
            'substring', 'replace', 'String'].includes(name);
        }
        if (ts.isParenthesizedExpression(e)
          || ts.isAsExpression(e) || ts.isNonNullExpression(e)) {
          return stringish(e.expression);
        }
        return false;
      };
      const sinkWalk = (n: ts.Node): void => {
        if (!ok) return;
        if (ts.isCallExpression(n) || ts.isNewExpression(n)) {
          const callee = n.expression;
          const args = n.arguments ?? [];
          // f.call/apply/bind and Reflect.apply shapes.
          if (ts.isPropertyAccessExpression(callee)
            && ['call', 'apply', 'bind'].includes(callee.name.text)) {
            const baseMask = taintOf(callee.expression);
            const codeArg = callee.name.text === 'apply'
              ? (args[1] && ts.isArrayLiteralExpression(args[1])
                ? args[1].elements[0] : args[1])
              : args[1];
            if ((baseMask & EVALFN)
              || ((baseMask & TIMER) && stringish(codeArg))) {
              ok = false;
              return;
            }
          } else {
            const mask = taintOf(callee);
            if ((mask & EVALFN)
              || ((mask & TIMER) && stringish(args[0]))) {
              ok = false;
              return;
            }
          }
        }
        if (ts.isTaggedTemplateExpression(n)
          && taintOf(n.tag)) {
          ok = false;
          return;
        }
        n.forEachChild(sinkWalk);
      };
      sinkWalk(sf);
      // Eval-adjacent sinks, same principle as the timer
      // sink: code-from-string primitives. A script element,
      // HTML injection with handler/script markup or a
      // non-literal string, a worker built from a string or
      // blob, importScripts and javascript: URLs fail; plain
      // literal markup and bundled worker files keep.
      const htmlDanger = (e: ts.Expression | undefined): boolean => {
        if (!e) return false;
        const folded = foldedString(e);
        if (folded !== null) {
          return /<\s*script|\bon\w+\s*=|javascript:/i.test(folded);
        }
        if (ts.isTemplateExpression(e)) {
          return e.templateSpans.some(span =>
            /<|on\w+\s*=/.test(span.literal.text))
            || /</.test(e.head.text);
        }
        return stringish(e);
      };
      const urlDanger = (value: string | null): boolean =>
        value !== null
        && /^\s*(?:javascript:|data:text\/html)/i.test(value);
      const propsUrlDanger = (
        e: ts.Expression | undefined): boolean => {
        const props = resolveObjectProps(e);
        if (!props) return false;
        return ['href', 'src', 'action', 'formAction',
          'xlinkHref'].some((key) =>
          urlDanger(props.get(key)?.value ?? null));
      };
      const sinkWalk2 = (n: ts.Node): void => {
        if (!ok) return;
        // JSX spread carries href exactly like the named
        // attribute: {...{href: 'javascript:...'}} and a
        // props variable holding it both fail; a legit
        // spread href keeps.
        if (ts.isJsxSpreadAttribute(n)
            && propsUrlDanger(n.expression)) {
          ok = false; return;
        }
        if (ts.isJsxAttribute(n)
          && ['href', 'src', 'action', 'formAction', 'xlinkHref']
            .includes(n.name.text)
          && n.initializer) {
          const value = ts.isStringLiteral(n.initializer)
            ? n.initializer.text
            : ts.isJsxExpression(n.initializer)
              && n.initializer.expression
              ? foldedString(n.initializer.expression)
                ?? (ts.isTemplateExpression(
                      n.initializer.expression)
                    ? n.initializer.expression.head.text : null)
              : null;
          if (value !== null
              && /^\s*(?:javascript:|data:text\/html)/i
                .test(value)) {
            ok = false; return;
          }
        }
        if (ts.isBinaryExpression(n)
          && n.operatorToken.kind === ts.SyntaxKind.EqualsToken
          && ts.isPropertyAccessExpression(n.left)
          && ['innerHTML', 'outerHTML'].includes(n.left.name.text)
          && htmlDanger(n.right)) {
          ok = false; return;
        }
        if (ts.isBinaryExpression(n)
          && n.operatorToken.kind === ts.SyntaxKind.EqualsToken
          && ts.isPropertyAccessExpression(n.left)
          && ['href', 'src'].includes(n.left.name.text)) {
          const folded = foldedString(n.right);
          if (folded !== null
            && /^\s*javascript:/i.test(folded)) {
            ok = false; return;
          }
        }
        if (ts.isCallExpression(n)) {
          const callee = n.expression;
          const name = ts.isIdentifier(callee) ? callee.text
            : ts.isPropertyAccessExpression(callee)
              ? callee.name.text : null;
          if ((name === 'createElement'
              || name === 'createElementNS')
            && n.arguments.some((arg) =>
              foldedString(arg)?.toLowerCase() === 'script')) {
            ok = false; return;
          }
          // React.createElement('a', {href: 'javascript:'})
          // and a props variable in that seat, same sink.
          if (name === 'createElement'
              && propsUrlDanger(n.arguments[1])) {
            ok = false; return;
          }
          if (name === 'setAttribute'
              && ['href', 'src', 'action', 'formaction']
                .includes(foldedString(n.arguments[0])
                  ?.toLowerCase() ?? '')
              && urlDanger(foldedString(n.arguments[1]))) {
            ok = false; return;
          }
          if (name === 'insertAdjacentHTML'
            && htmlDanger(n.arguments[1])) {
            ok = false; return;
          }
          if ((name === 'write' || name === 'writeln')
            && ts.isPropertyAccessExpression(callee)
            && ts.isIdentifier(callee.expression)
            && callee.expression.text === 'document'
            && htmlDanger(n.arguments[0])) {
            ok = false; return;
          }
          if (name === 'importScripts') { ok = false; return; }
        }
        if (ts.isNewExpression(n)) {
          const callee = n.expression;
          const name = ts.isIdentifier(callee) ? callee.text
            : ts.isPropertyAccessExpression(callee)
              ? callee.name.text : null;
          if ((name === 'Worker' || name === 'SharedWorker')
            && n.arguments?.[0]) {
            const arg = n.arguments[0];
            const folded = foldedString(arg);
            const blob = (ts.isCallExpression(arg)
              && ts.isPropertyAccessExpression(arg.expression)
              && arg.expression.name.text === 'createObjectURL')
              || (ts.isIdentifier(arg) && blobVars.has(arg.text));
            if (blob || (folded !== null
                && !/\.(js|ts|mjs)(\?|$)/.test(folded))
              || (folded === null && stringish(arg))) {
              ok = false; return;
            }
          }
        }
        n.forEachChild(sinkWalk2);
      };
      sinkWalk2(sf);
      // Export masks for cross-file provenance: what label an
      // importer of each exported name receives.
      exportMasks = new Map();
      const putExport = (name: string, value: number,
        ret: number): void => {
        const prev = exportMasks.get(name) ?? { value: 0, ret: 0 };
        exportMasks.set(name, {
          value: prev.value | value, ret: prev.ret | ret });
      };
      const hasExport = (node: ts.Node): boolean =>
        Boolean((node as { modifiers?: readonly ts.Modifier[] })
          .modifiers?.some(m =>
            m.kind === ts.SyntaxKind.ExportKeyword));
      const hasDefault = (node: ts.Node): boolean =>
        Boolean((node as { modifiers?: readonly ts.Modifier[] })
          .modifiers?.some(m =>
            m.kind === ts.SyntaxKind.DefaultKeyword));
      for (const stmt of sf.statements) {
        if (ts.isExportDeclaration(stmt)) {
          if (stmt.moduleSpecifier) {
            for (const [name, mask] of seed.reExports) {
              putExport(name, mask.value, mask.ret);
            }
          } else if (stmt.exportClause
            && ts.isNamedExports(stmt.exportClause)) {
            for (const el of stmt.exportClause.elements) {
              const local = (el.propertyName ?? el.name).text;
              putExport(el.name.text, varTaint.get(local) ?? 0,
                fnReturn.get(local) ?? 0);
            }
          }
        } else if (ts.isExportAssignment(stmt)) {
          const expr = stmt.expression;
          putExport('default', taintOf(expr),
            ts.isArrowFunction(expr) || ts.isFunctionExpression(expr)
              ? returnTaint(expr)
              : ts.isIdentifier(expr)
                ? (fnReturn.get(expr.text) ?? 0) : 0);
        } else if (ts.isVariableStatement(stmt) && hasExport(stmt)) {
          for (const decl of stmt.declarationList.declarations) {
            if (ts.isIdentifier(decl.name)) {
              putExport(decl.name.text,
                varTaint.get(decl.name.text) ?? 0,
                fnReturn.get(decl.name.text) ?? 0);
            }
          }
        } else if (ts.isFunctionDeclaration(stmt)
          && hasExport(stmt)) {
          putExport(hasDefault(stmt) ? 'default'
            : (stmt.name?.text ?? 'default'), 0, returnTaint(stmt));
        } else if (ts.isClassDeclaration(stmt) && hasExport(stmt)) {
          putExport(hasDefault(stmt) ? 'default'
            : (stmt.name?.text ?? 'default'), 0, 0);
        }
      }
      importContrib = [];
      for (const stmt of sf.statements) {
        if (!ts.isImportDeclaration(stmt) || !stmt.importClause
          || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
        const spec = stmt.moduleSpecifier.text;
        const push = (local: string, orig: string): void => {
          const mask = varTaint.get(local) ?? 0;
          if (mask) importContrib.push({ spec, orig, mask });
        };
        if (stmt.importClause.name) {
          push(stmt.importClause.name.text, 'default');
        }
        const nb = stmt.importClause.namedBindings;
        if (nb && ts.isNamedImports(nb)) {
          for (const el of nb.elements) {
            push(el.name.text,
              (el.propertyName ?? el.name).text);
          }
        }
      }
    }
    visit(sf);
    return { ok, exports: exportMasks,
      contributions: importContrib };
  };
  // Cross-file provenance: an imported name carries the
  // label of the export it binds to (named, default,
  // namespace, re-export and dynamic import alike), iterated
  // to a fixpoint over the gathered sources. A legit imported
  // timer called with a function stays DEV-ONLY: the sink is
  // still a string call. When no export carries a label, one
  // pass decides, so clean fixtures pay no iteration cost.
  // Deferred until the page guard shape passes below: only a
  // dev-only candidate pays the transitive screen, so grading
  // every real lens does not re-screen its whole surface.
  const screenAll = (): boolean => {
    const emptySeed = (): TaintSeed => ({
      varTaint: new Map(), propTaint: new Map(),
      fnReturn: new Map(), dynamic: new Map(),
      reExports: new Map(),
    });
    const exportsByFile = new Map<string, Map<string, ExportMask>>();
    const seedFor = (file: string, src: string): TaintSeed => {
      const seed = emptySeed();
      const ast = ts.createSourceFile(file, src,
        ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      const fromModule = (spec: string) => {
        const target = resolveSource(spec, file);
        return target ? exportsByFile.get(target) : undefined;
      };
      const bindImport = (local: string,
        mask: ExportMask | undefined): void => {
        if (!mask) return;
        if (mask.value) seed.varTaint.set(local, mask.value);
        if (mask.ret) seed.fnReturn.set(local, mask.ret);
      };
      const bindNamespace = (exports:
        Map<string, ExportMask> | undefined): void => {
        if (!exports) return;
        for (const [name, mask] of exports) {
          if (mask.value) seed.propTaint.set(name, mask.value);
          if (mask.ret) seed.fnReturn.set(name, mask.ret);
        }
      };
      for (const stmt of ast.statements) {
        if (ts.isImportDeclaration(stmt) && stmt.importClause
          && ts.isStringLiteral(stmt.moduleSpecifier)) {
          const exports = fromModule(stmt.moduleSpecifier.text);
          if (!exports) continue;
          if (stmt.importClause.name) {
            bindImport(stmt.importClause.name.text,
              exports.get('default'));
          }
          const nb = stmt.importClause.namedBindings;
          if (nb && ts.isNamespaceImport(nb)) {
            let all = 0;
            for (const mask of exports.values()) {
              all |= mask.value | mask.ret;
            }
            if (all) seed.varTaint.set(nb.name.text, all);
            bindNamespace(exports);
          }
          if (nb && ts.isNamedImports(nb)) {
            for (const el of nb.elements) {
              bindImport(el.name.text, exports.get(
                (el.propertyName ?? el.name).text));
            }
          }
        }
        if (ts.isExportDeclaration(stmt) && stmt.moduleSpecifier
          && ts.isStringLiteral(stmt.moduleSpecifier)) {
          const exports = fromModule(stmt.moduleSpecifier.text);
          if (!exports) continue;
          if (stmt.exportClause
            && ts.isNamedExports(stmt.exportClause)) {
            for (const el of stmt.exportClause.elements) {
              const mask = exports.get(
                (el.propertyName ?? el.name).text);
              if (mask) seed.reExports.set(el.name.text, mask);
            }
          } else if (!stmt.exportClause) {
            for (const [name, mask] of exports) {
              if (name !== 'default') {
                seed.reExports.set(name, mask);
              }
            }
          } else if (ts.isNamespaceExport(stmt.exportClause)) {
            // export * as ns from './timer': the namespace
            // object carries every export's label, so
            // ns.t('x') sinks exactly like t('x').
            let all = 0;
            for (const mask of exports.values()) {
              all |= mask.value | mask.ret;
            }
            if (all) {
              seed.reExports.set(stmt.exportClause.name.text,
                { value: all, ret: all });
            }
          }
        }
      }
      const scanDynamic = (n: ts.Node): void => {
        if (ts.isCallExpression(n)
          && n.expression.kind === ts.SyntaxKind.ImportKeyword
          && n.arguments[0]
          && ts.isStringLiteral(n.arguments[0])) {
          const spec = n.arguments[0].text;
          const exports = fromModule(spec);
          if (exports) {
            let all = 0;
            for (const mask of exports.values()) {
              all |= mask.value | mask.ret;
            }
            if (all) seed.dynamic.set(spec, all);
            bindNamespace(exports);
          }
        }
        n.forEachChild(scanDynamic);
      };
      scanDynamic(ast);
      return seed;
    };
    // Labels written into imported bindings by another
    // file (Provider value into an imported context),
    // merged into the source export mask each iteration.
    const contribByFile = new Map<string, Map<string, number>>();
    const applyContrib = (file: string,
      exports: Map<string, ExportMask>): void => {
      const contrib = contribByFile.get(file);
      if (!contrib) return;
      for (const [name, mask] of contrib) {
        const prev = exports.get(name) ?? { value: 0, ret: 0 };
        exports.set(name, {
          value: prev.value | mask, ret: prev.ret });
      }
    };
    let allOk = true;
    for (let iter = 0; iter <= sources.size + 1; iter++) {
      allOk = true;
      let changed = false;
      let anyLabel = false;
      for (const [file, src] of sources) {
        const result = screenTransitive(file, src,
          seedFor(file, src));
        if (!result.ok) allOk = false;
        applyContrib(file, result.exports);
        const prev = exportsByFile.get(file);
        const same = prev && prev.size === result.exports.size
          && [...result.exports].every(([name, mask]) => {
            const old = prev.get(name);
            return old && old.value === mask.value
              && old.ret === mask.ret;
          });
        if (!same) changed = true;
        for (const mask of result.exports.values()) {
          if (mask.value || mask.ret) anyLabel = true;
        }
        exportsByFile.set(file, result.exports);
        for (const contrib of result.contributions) {
          const target = resolveSource(contrib.spec, file);
          if (!target) continue;
          let byName = contribByFile.get(target);
          if (!byName) {
            byName = new Map();
            contribByFile.set(target, byName);
          }
          const merged = (byName.get(contrib.orig) ?? 0)
            | contrib.mask;
          if (merged !== byName.get(contrib.orig)) {
            byName.set(contrib.orig, merged);
            changed = true;
            anyLabel = true;
          }
        }
      }
      for (const [file, exports] of exportsByFile) {
        applyContrib(file, exports);
      }
      if (!changed || !anyLabel) break;
    }
    return allOk;
  };
  const sf = ts.createSourceFile(page[0], page[1], ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let imported = false;
  let guardOk = false;
  const guardNames = new Set<string>();
  const guardNamespaces = new Set<string>();
  for (const stmt of sf.statements) {
    if (!ts.isImportDeclaration(stmt) || !stmt.importClause) continue;
    const spec = ts.isStringLiteral(stmt.moduleSpecifier)
      ? stmt.moduleSpecifier.text : '';
    if (spec !== 'next/navigation') continue;
    const nb = stmt.importClause.namedBindings;
    if (nb && ts.isNamespaceImport(nb)) {
      guardNamespaces.add(nb.name.text);
    }
    if (nb && ts.isNamedImports(nb)) {
      for (const el of nb.elements) {
        if ((el.propertyName?.text ?? el.name.text) === 'notFound'
          && !el.isTypeOnly) guardNames.add(el.name.text);
      }
    }
  }
  const guardBodyOk = (body: ts.Block | undefined,
    params: readonly ts.ParameterDeclaration[]): boolean => {
    if (!body || params.length > 1) return false;
    // No shadowed process/notFound, no default that runs
    // before the guard.
    for (const param of params) {
      if (!ts.isIdentifier(param.name)) return false;
      if (param.initializer) return false;
      if (['process', 'notFound'].includes(param.name.text)
        || guardNames.has(param.name.text)
        || guardNamespaces.has(param.name.text)) {
        return false;
      }
    }
    const stmts = body.statements;
    if (stmts.length !== 2 || !ts.isReturnStatement(stmts[1])) return false;
    const g = stmts[0];
    if (!ts.isIfStatement(g) || g.elseStatement) return false;
    const cond = g.expression;
    if (!ts.isBinaryExpression(cond)
      || cond.operatorToken.kind !== ts.SyntaxKind.EqualsEqualsEqualsToken
      || !ts.isPropertyAccessExpression(cond.left)
      || cond.left.name.text !== 'NODE_ENV'
      || !ts.isPropertyAccessExpression(cond.left.expression)
      || cond.left.expression.name.text !== 'env'
      || !ts.isIdentifier(cond.left.expression.expression)
      || cond.left.expression.expression.text !== 'process'
      || !ts.isStringLiteral(cond.right)
      || cond.right.text !== 'production') return false;
    const then = ts.isBlock(g.thenStatement)
      ? g.thenStatement.statements : [g.thenStatement];
    if (!(then.length === 1 && ts.isExpressionStatement(then[0])
      && ts.isCallExpression(then[0].expression)
      && then[0].expression.arguments.length === 0)) return false;
    const callee = then[0].expression.expression;
    return (ts.isIdentifier(callee) && guardNames.has(callee.text))
      || (ts.isPropertyAccessExpression(callee)
        && callee.name.text === 'notFound'
        && ts.isIdentifier(callee.expression)
        && guardNamespaces.has(callee.expression.text));
  };
  const literalOnly = (node: ts.Node): boolean => {
    if (ts.isStringLiteral(node) || ts.isNumericLiteral(node)
      || node.kind === ts.SyntaxKind.TrueKeyword
      || node.kind === ts.SyntaxKind.FalseKeyword
      || node.kind === ts.SyntaxKind.NullKeyword
      || ts.isNoSubstitutionTemplateLiteral(node)) return true;
    if (ts.isPrefixUnaryExpression(node)
      && node.operator === ts.SyntaxKind.MinusToken) {
      return literalOnly(node.operand);
    }
    if (ts.isArrayLiteralExpression(node)) {
      return node.elements.every(literalOnly);
    }
    if (ts.isObjectLiteralExpression(node)) {
      return node.properties.every(prop =>
        ts.isPropertyAssignment(prop)
        && !ts.isComputedPropertyName(prop.name)
        && literalOnly(prop.initializer));
    }
    return false;
  };
  const localFns = new Map<string, ts.FunctionDeclaration>();
  const localArrows = new Map<string,
    ts.ArrowFunction | ts.FunctionExpression>();
  for (const stmt of sf.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name) {
      localFns.set(stmt.name.text, stmt);
    }
  }
  for (const stmt of sf.statements) {
    if (ts.isExpressionStatement(stmt)
      && ts.isStringLiteral(stmt.expression)
      && stmt.expression.text === 'use client') {
      continue;
    }
    if (ts.isImportDeclaration(stmt)) {
      if (stmt.importClause?.isTypeOnly) continue;
      const spec = ts.isStringLiteral(stmt.moduleSpecifier)
        ? stmt.moduleSpecifier.text : '';
      if (!stmt.importClause) {
        if (spec.endsWith('.css') || specOk(spec, page[0])) continue;
        return false;
      }
      if (!specOk(spec, page[0]) && !spec.endsWith('.css')) return false;
      const bindings: string[] = [];
      const nb = stmt.importClause.namedBindings;
      if (stmt.importClause.name) bindings.push(stmt.importClause.name.text);
      if (nb && ts.isNamespaceImport(nb)) bindings.push(nb.name.text);
      if (nb && ts.isNamedImports(nb)) {
        for (const el of nb.elements) bindings.push(el.name.text);
      }
      if (bindings.includes('process')) return false;
      if (bindings.some(b => guardNames.has(b))
        && spec !== 'next/navigation') {
        return false;
      }
      if (spec === 'next/navigation'
        && stmt.importClause.namedBindings
        && ts.isNamespaceImport(stmt.importClause.namedBindings)) {
        imported = true;
      }
      if (spec === 'next/navigation'
        && stmt.importClause.namedBindings
        && ts.isNamedImports(stmt.importClause.namedBindings)) {
        for (const el of stmt.importClause.namedBindings.elements) {
          if ((el.propertyName?.text ?? el.name.text) === 'notFound'
            && !el.isTypeOnly) imported = true;
        }
      }
      continue;
    }
    if (ts.isTypeAliasDeclaration(stmt)
      || ts.isInterfaceDeclaration(stmt)) continue;
    if (ts.isVariableStatement(stmt)) {
      const exported = stmt.modifiers?.some(
        m => m.kind === ts.SyntaxKind.ExportKeyword);
      // Literal metadata/config exports, or local literals.
      const okDecls = stmt.declarationList.declarations.every(d => {
        if (!ts.isIdentifier(d.name) || !d.initializer) return false;
        if (!exported && (ts.isArrowFunction(d.initializer)
          || ts.isFunctionExpression(d.initializer))) {
          localArrows.set(d.name.text, d.initializer);
          return true;
        }
        return (!exported || ['metadata', 'viewport', 'dynamic',
          'revalidate', 'runtime'].includes(d.name.text))
          && literalOnly(d.initializer);
      });
      if (!okDecls) return false;
      continue;
    }
    if (ts.isFunctionDeclaration(stmt)) {
      const isDefault = stmt.modifiers?.some(
        m => m.kind === ts.SyntaxKind.ExportKeyword)
        && stmt.modifiers?.some(
          m => m.kind === ts.SyntaxKind.DefaultKeyword);
      if (isDefault) {
        if (stmt.asteriskToken || stmt.name?.text === 'notFound') {
          return false;
        }
        guardOk = guardBodyOk(stmt.body, stmt.parameters);
        if (!guardOk) return false;
      } else if (stmt.modifiers?.some(
        m => m.kind === ts.SyntaxKind.ExportKeyword)) {
        // Exported helpers (generateMetadata and friends) are
        // invoked around rendering: never exempt with them.
        return false;
      }
      continue;
    }
    if (ts.isExportAssignment(stmt) && !stmt.isExportEquals) {
      const expr = stmt.expression;
      if (ts.isArrowFunction(expr) || ts.isFunctionExpression(expr)) {
        if (expr.asteriskToken) return false;
        guardOk = ts.isBlock(expr.body)
          && guardBodyOk(expr.body, expr.parameters);
      } else if (ts.isIdentifier(expr) && localArrows.has(expr.text)) {
        const fn = localArrows.get(expr.text)!;
        if (fn.asteriskToken) return false;
        guardOk = ts.isBlock(fn.body)
          && guardBodyOk(fn.body, fn.parameters);
      } else if (ts.isIdentifier(expr) && localFns.has(expr.text)) {
        const fn = localFns.get(expr.text)!;
        if (fn.asteriskToken || fn.name?.text === 'notFound') {
          return false;
        }
        guardOk = guardBodyOk(fn.body, fn.parameters);
      } else return false;
      if (!guardOk) return false;
      continue;
    }
    return false;
  }
  return imported && guardOk && screenAll();
}
function checkLens(lensId: string): LensCheck {
  const { sources, truncated } = gatherSources(join(LENSES_DIR, lensId, 'page.tsx'));
  const src = [...sources.values()].join('\n');
  const loc = src.split('\n').length;

  const checks = {
    usesLensShell: /<LensShell\b|LensShell.*lensId/.test(src),
    hasLoadingState: /Skeleton|Loader2|Spinner|isLoading|Loading\.\.\.|"Loading"|'Loading'/.test(src),
    hasEmptyState: /EmptyState|EmptyStateCTA|"No \w+"|'No \w+'|emptyState|noData|"empty"/.test(src),
    hasErrorState: /ErrorState|"Error|'Error|catch \(|onError|isError|error\?\.message/.test(src),
    hasInteractivity: /onClick=|<button|<Button|<form|<input|<textarea|onSubmit/.test(src),
    hasKeyboardShortcut: /useLensCommand|keyboardShortcut|onKeyDown/.test(src),
    isResponsive: /\bsm:|\bmd:|\blg:|\bxl:/.test(src),
    hasFocusStyles: /focus:|focus-visible:|focus-within:/.test(src),
    hasIcons: /from\s+['"]lucide-react['"]|from\s+['"]@heroicons/.test(src),
    nonStub: loc >= 100,
  };
  const score = Object.values(checks).filter(Boolean).length;
  if (isDevOnlyFixture(sources, truncated)) {
    return { lensId, loc, filesScanned: sources.size, truncated, checks, score, tier: 'DEV-ONLY' };
  }
  const redirectsTo = redirectTarget(lensId, sources);
  if (redirectsTo) {
    return { lensId, loc, filesScanned: sources.size, truncated, checks, score, tier: 'REDIRECT', redirectsTo };
  }
  const tier = score >= 8 ? 'PRODUCTION-GRADE' : score >= 5 ? 'SHIPPABLE' : 'STUB';
  return { lensId, loc, filesScanned: sources.size, truncated, checks, score, tier };
}

// ── Run ──────────────────────────────────────────────────────────

const lenses = focusLens ? [focusLens] : discoverLenses();
const results = lenses.map(checkLens);

if (jsonOutput) {
  console.log(JSON.stringify(results, null, 2));
  process.exit(0);
}

const tally = { 'PRODUCTION-GRADE': 0, SHIPPABLE: 0, STUB: 0, REDIRECT: 0, 'DEV-ONLY': 0 };
for (const r of results) tally[r.tier]++;

console.log('\nProduction-Grade Per-Lens Gate — Sprint 17');
console.log('═'.repeat(60));
console.log(`Discovered ${results.length} lenses\n`);

// Summary table.
console.log('Score | Tier              | Lens');
console.log('------|-------------------|----------------');
for (const r of results.sort((a, b) => b.score - a.score || a.lensId.localeCompare(b.lensId))) {
  const tierIcon = r.tier === 'PRODUCTION-GRADE' ? '✓' : r.tier === 'SHIPPABLE' ? '~' : r.tier === 'REDIRECT' ? '→' : r.tier === 'DEV-ONLY' ? '◇' : '✗';
  const note = r.tier === 'REDIRECT' ? ` (redirects to ${r.redirectsTo}, graded there)` : '';
  console.log(`${r.score}/10  | ${tierIcon} ${r.tier.padEnd(16)} | ${r.lensId}${note}`);
}

console.log('\n' + '═'.repeat(60));
console.log(`PRODUCTION-GRADE: ${tally['PRODUCTION-GRADE']}`);
console.log(`SHIPPABLE:        ${tally.SHIPPABLE}`);
console.log(`STUB:             ${tally.STUB}`);
console.log(`REDIRECT:         ${tally.REDIRECT}  (retired routes that only forward to another lens; not graded)`);
console.log(`DEV-ONLY:         ${tally['DEV-ONLY']}  (production-404 fixture routes; not graded)`);
console.log('═'.repeat(60));

const truncatedCount = results.filter(r => r.truncated).length;
if (truncatedCount > 0) {
  console.log(`\nNote: ${truncatedCount} lens walk(s) hit the ${MAX_FILES_PER_LENS}-file cap; their scores are computed from a partial (majority) surface.`);
}

// Detail for the lowest-scoring lenses (worst offenders to fix first).
const worst = results.filter(r => r.tier === 'STUB').sort((a, b) => a.score - b.score).slice(0, 10);
if (worst.length > 0) {
  console.log('\nTop 10 STUB lenses — fix these first to unblock the gate:');
  for (const r of worst) {
    const missing = Object.entries(r.checks).filter(([_, v]) => !v).map(([k]) => k);
    console.log(`\n  ${r.lensId} (${r.score}/10, ${r.loc} LOC across ${r.filesScanned} files):`);
    console.log(`    missing: ${missing.join(', ')}`);
  }
}

// Strict mode (the default): fail if any lens is below SHIPPABLE.
if (strict && tally.STUB > 0) {
  console.log(`\n✗ STRICT MODE: ${tally.STUB} lenses below SHIPPABLE threshold. Run with --soft for a report-only pass.`);
  process.exit(1);
}

console.log(strict
  ? `\n✓ All lenses at SHIPPABLE or above; gate passes.`
  : `\nSoft mode: ${tally.STUB} stub-lens(es) noted; exit 0. Run without --soft to enforce.`);
process.exit(0);
