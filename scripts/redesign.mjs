#!/usr/bin/env node
// scripts/redesign.mjs — the repeated parts of a lens redesign, done once.
//
//   node scripts/redesign.mjs brief <lens>    what the app is today, on one page
//        [--domain <name>]  when its actions live under another name (restaurant uses food)
//   node scripts/redesign.mjs looks           every look already taken, one line each
//   node scripts/redesign.mjs start <lens> --identity "The …"   begins its dossier and handoff
//   node scripts/redesign.mjs check <lens>    everything a finished redesign needs, then the
//                                             site-wide rules CI would fail you on
//        [--quick]  only the wiring list     [--base <ref>]  compare with (origin/main)
//
// `brief` replaces the first hour of searching; `check` runs before every push. They print
// only what needs attention. Neither replaces the browser walk (playbook step 6).

import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FE = "concord-frontend";
const read = (root, f) => { try { return readFileSync(path.join(root, f), "utf8"); } catch { return ""; } };
const git = (root, ...args) => {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 });
  if (r.status > 1 || r.error) throw new Error(`git ${args[0]}: ${r.error?.message ?? r.stderr.trim()}`);
  return r.stdout.split("\n").filter(Boolean);
};
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Every action the domain registers, by its literal name. */
export function actionsOf(domain, sources) {
  const re = new RegExp(`\\b(?:register|registerLensAction)\\(\\s*["'\`]${esc(domain)}["'\`]\\s*,\\s*["'\`]([\\w.:-]+)["'\`]`, "g");
  const names = new Set();
  for (const text of sources) for (const m of text.matchAll(re)) names.add(m[1]);
  return [...names].sort();
}

/** The shared pieces a finished app has, and where each lives. `lens` is its id on the shelf. */
export function wiring(lens, get, files) {
  const has = (f) => files.includes(f);
  const key = `(?:'${esc(lens)}'|${/^\w+$/.test(lens) ? `\\b${lens}` : "(?!)"})`;
  const entry = new RegExp(`^\\s*${key}:`, "m");
  const screens = files.filter((f) => f.startsWith(`${FE}/components/${lens}/`) && !/\.test\./.test(f)).map(get).join("\n");
  const visitor = [...get(`${FE}/lib/guest-constants.ts`).matchAll(/^\s*'([a-z0-9-]+)\.([\w-]+)',/gm)]
    .some(([, domain, action]) => domain === lens || new RegExp(`['"]${esc(action)}['"]`).test(screens));
  const written = (f) => has(f) && !get(f).includes("TODO(");
  const passports = get("server/lib/handoff/passports.js");
  return [
    ["on the shelf, with its nickname", new RegExp(`id: '${esc(lens)}'[^\\n]*nickname: '`).test(get(`${FE}/lib/shell/shelf.ts`)), `${FE}/lib/shell/shelf.ts`],
    ["its own bars (frame)", entry.test(get(`${FE}/lib/shell/app-frame.ts`)), `${FE}/lib/shell/app-frame.ts`],
    ["one true sentence for shared links", entry.test(get(`${FE}/lib/shell/app-lines.ts`)), `${FE}/lib/shell/app-lines.ts`],
    ["sample work for its photo", entry.test(get(`${FE}/scripts/app-screen-samples.mjs`)), `${FE}/scripts/app-screen-samples.mjs`],
    ["its photo", has(`${FE}/public/app-screens/${lens}.webp`), `node scripts/capture-app-screens.mjs ${lens} (in ${FE})`],
    ["works signed out", visitor, `${FE}/lib/guest-constants.ts and docs/audits/GUEST_READ_AUDIT.md`],
    ["its work can move to other apps", new RegExp(`app: ["']${esc(lens)}["']`).test(passports), "server/lib/handoff/{passports,steps,takers}.js"],
    ["identity in the registry", new RegExp(`^\\| \`${esc(lens)}\``, "m").test(get("docs/IDENTITY_REGISTRY.md")), "docs/IDENTITY_REGISTRY.md"],
    ["dossier, with every old action accounted for", written(`docs/lens-dossiers/${lens}.md`), `docs/lens-dossiers/${lens}.md`],
    ["handoff note", written(`docs/lens-handoffs/${lens}-handoff.md`), `docs/lens-handoffs/${lens}-handoff.md`],
  ];
}

/** Tests that read the source tree: they judge a new file without importing it. */
export const isTreeTest = (text) => /\b(?:readdirSync|globSync|walk\w*)\(/.test(text);

/** What each action is for, and whether any screen names it. */
function survey(root, domain) {
  const regs = git(root, "grep", "-lE", `(register|registerLensAction|on|put)\\(["'\`]${domain}["'\`]`, "--", "server/*.js", ":!server/tests");
  const actions = actionsOf(domain, regs.map((f) => read(root, f)));
  // One pass over the frontend for every quoted name, instead of one search per action.
  const used = new Set();
  if (actions.length) for (const hit of git(root, "grep", "-hoE", `["'\`]([a-z0-9-]+\\.)?(${actions.map(esc).join("|")})["'\`]`, "--", `${FE}/**/*.ts`, `${FE}/**/*.tsx`, ":!*.test.*", ":!*/tests/*")) used.add(hit.slice(1, -1).split(".").pop());
  return { regs, actions, used, hidden: actions.filter((a) => !used.has(a)) };
}

function brief(root, lens, domain) {
  const files = git(root, "ls-files", "--cached", "--others", "--exclude-standard");
  const get = (f) => read(root, f);
  const mine = (dir) => files.filter((f) => f.startsWith(dir) && /\.(tsx?|css)$/.test(f) && !/\.test\./.test(f));
  const lines = (f) => get(f).split("\n").length;
  const screens = [...mine(`${FE}/app/lenses/${lens}/`), ...mine(`${FE}/components/${lens}/`)]
    .map((f) => [lines(f), f.slice(FE.length + 1)]).sort((a, b) => b[0] - a[0]);
  const { regs, actions, used, hidden } = survey(root, domain);
  const tests = git(root, "grep", "-lE", `["'\`]${lens}["'\`]|lenses/${lens}\\b|components/${lens}/`, "--", "*.test.js", "*.test.ts", "*.test.tsx", "scripts/*.mjs");
  const outside = git(root, "grep", "-lE", `components/${lens}/|["'\`]${lens}\\.[a-zA-Z]`, "--", `${FE}/**/*.ts`, `${FE}/**/*.tsx`, "server/lib/*.js", "server/domains/*.js", "server/emergent/*.js")
    .filter((f) => !f.includes(`/${lens}/`) && !f.endsWith(`domains/${lens}.js`) && !/\.test\./.test(f));
  const cap = (list, n = 25) => list.slice(0, n).join("\n") + (list.length > n ? `\n  … ${list.length - n} more` : "");
  const say = (title, body) => console.log(`\n## ${title}\n${body || "  none"}`);

  console.log(`# ${lens}: today`);
  say("Shelf", get(`${FE}/lib/shell/shelf.ts`).split("\n").filter((l) => new RegExp(`'${esc(lens)}'`).test(l)).join("\n"));
  say(`Screens (${screens.length} files, ${screens.reduce((n, s) => n + s[0], 0)} lines)`, cap(screens.map(([n, f]) => `  ${String(n).padStart(5)} ${f}`), 15));
  say(`Backend actions (${actions.length}) in ${regs.join(", ") || "nowhere"}`, actions.length ? `  shown: ${actions.filter((a) => used.has(a)).join(" ") || "none"}` : "");
  say(`No screen names these (${hidden.length}): use, merge, retire or hold each`, hidden.length ? `  ${hidden.join(" ")}` : "");
  if (!actions.length) console.log("  This app's actions may live under another name: try --domain");
  say(`Tests that will notice (${tests.length})`, cap(tests.map((f) => `  ${f}`)));
  say(`Other code that leans on it (${outside.length})`, cap(outside.map((f) => `  ${f}`)));
  say("Notes to read", files.filter((f) => /^docs\//.test(f) && new RegExp(`(^|/)${esc(lens)}([./-]|$)`).test(f)).map((f) => `  ${f}`).join("\n"));
  say("Still to wire", wiring(lens, get, files).filter(([, ok]) => !ok).map(([what, , where]) => `  ${what}: ${where}`).join("\n"));
}

/** Each taken look in one line: concept, type, signature. */
export const looksOf = (registry) => registry.split("\n").filter((l) => /^\| `/.test(l)).map((l) => {
  const [lens, identity, , palette, type] = l.split("|").slice(1).map((c) => c.trim());
  const cut = (s, n) => (s.length > n ? `${s.slice(0, n).replace(/\s+\S*$/, "")}…` : s);
  return `${lens.replace(/`/g, "")}: ${cut(identity.replace(/\*\*/g, "").replace(/ ?\((?:approved )?20\d\d[^)]*\)/, ""), 90)} | ${cut(palette, 90)} | ${cut(type, 80)}`;
});

function start(root, lens, domain, identity) {
  const { actions, hidden } = survey(root, domain);
  const dossier = `# ${identity}

## 1. Identity

TODO(approved look, material, fonts, the one action colour)

**Signature moment.** TODO(what the server confirms, and what happens on screen; under 20 seconds to record)

Rooms, once each: TODO(rooms)

## 2. What it does

TODO(the person's main job, then what it does that the usual app can't)

Money is off.

## 3. Records

TODO(where its actions and records live, who can read them, what is public)

## 4. The old actions: used, merged or retired

${actions.length} actions when this began; no screen named ${hidden.length} of them: ${hidden.join(", ") || "none"}.

| | Actions |
|---|---|
| **Used** | TODO(sort these) ${actions.join(", ")} |
| **Merged** | |
| **Retired** | |
| **Held** | |
`;
  const handoff = `# Handoff: ${identity}

**Status:** TODO(what works, seen in a real browser)

- What it is and what became of every old action: \`docs/lens-dossiers/${lens}.md\`
- Screens: \`concord-frontend/components/${lens}/\`
- Records: TODO(server files)
- Links: TODO(what the address can open)

**For an agent.** TODO(which action reads it, and what to ask the person about first)

**Not built, on purpose or for now:** TODO(plain words)
`;
  for (const [f, text] of [[`docs/lens-dossiers/${lens}.md`, dossier], [`docs/lens-handoffs/${lens}-handoff.md`, handoff]]) {
    const to = path.join(root, f);
    if (existsSync(to)) { console.log(`kept   ${f}`); continue; }
    mkdirSync(path.dirname(to), { recursive: true }); writeFileSync(to, text); console.log(`wrote  ${f}`);
  }
  console.log(`\nNext: the app's lines in the shared files. \`check ${lens} --quick\` lists the ones still missing.`);
}

/**
 * Server packages a frontend test would pull in. CI's frontend job installs only the
 * frontend's own, so such a test passes on a full checkout and fails there.
 */
export function borrowed(test, get) {
  const seen = new Set(), found = new Set(), text = get(test);
  const stood = new Set([...text.matchAll(/vi\.mock\(\s*['"]([^'"]+)['"]/g)].map((m) => path.posix.join(path.posix.dirname(test), m[1])));
  const visit = (f) => {
    if (seen.has(f) || stood.has(f)) return;
    seen.add(f);
    for (const [, from] of get(f).matchAll(/^\s*(?:import|export)\s(?:[^;'"]*?\sfrom\s*)?["']([^"']+)["']/gm)) {
      if (from.startsWith(".")) visit(path.posix.join(path.posix.dirname(f), from));
      else if (!from.startsWith("node:") && !builtinModules.includes(from.split("/")[0])) found.add(`${from} (from ${f})`);
    }
  };
  for (const [, from] of text.matchAll(/(?:\bfrom|\bimport\(?|\)\(|\brequire\()\s*['"]((?:\.\.\/)+server\/[^'"]+\.m?js)['"]/g)) if (!new RegExp(`vi\\.mock\\(\\s*['"]${esc(from)}`).test(text)) visit(path.posix.join(path.posix.dirname(test), from));
  return [...found];
}

const run = (name, cwd, cmd, args, env = {}) => new Promise((done) => {
  const t0 = Date.now();
  const p = spawn(cmd, args, { cwd, env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0", ...env } });
  let out = "";
  p.stdout.on("data", (d) => { out += d; });
  p.stderr.on("data", (d) => { out += d; });
  p.on("error", (e) => done({ name, ok: false, out: e.message, s: 0 }));
  p.on("close", (code) => done({ name, ok: code === 0, out, s: Math.round((Date.now() - t0) / 1000) }));
});

/** The lines of a failed run worth reading. */
export function gist(out) {
  const keep = out.split("\n").filter((l) => /error TS|✖|×|^\s*not ok|FAIL|AssertionError|Error:|^\s*[-+] |\d+:\d+\s+(error|warning)|^\S+\.(tsx?|js)$|problem/.test(l) && !/^\s*[-+] (Expected|Received)/.test(l));
  const lines = [...new Set((keep.length ? keep : out.trim().split("\n").slice(-15)).map((l) => l.slice(0, 220)))];
  return lines.slice(0, 30).join("\n") + (lines.length > 30 ? `\n… ${lines.length - 30} more lines` : "");
}

async function check(root, lens, { quick, base }) {
  const files = git(root, "ls-files", "--cached", "--others", "--exclude-standard").filter((f) => existsSync(path.join(root, f)));
  const missing = wiring(lens, (f) => read(root, f), files).filter(([, ok]) => !ok);
  console.log(missing.length ? `Not wired yet (${missing.length}):\n${missing.map(([w, , where]) => `  ${w}: ${where}`).join("\n")}` : "Wiring: complete");
  if (quick) return missing.length === 0;

  const changed = [...new Set([
    ...git(root, "diff", "--name-only", "--diff-filter=d", `${base}...HEAD`), ...git(root, "diff", "--name-only", "--diff-filter=d", "HEAD"),
    ...git(root, "ls-files", "--others", "--exclude-standard"),
  ])];
  const fe = path.join(root, FE); const srv = path.join(root, "server");
  const feCode = changed.filter((f) => f.startsWith(`${FE}/`) && /\.(tsx?|mjs|js)$/.test(f)).map((f) => f.slice(FE.length + 1));
  const srvCode = changed.filter((f) => f.startsWith("server/") && /\.(m?js)$/.test(f)).map((f) => f.slice(7));
  const names = new RegExp(`["'\`]${esc(lens)}["'\`.]|lenses/${esc(lens)}\\b|components/${esc(lens)}/`);
  const feTests = files.filter((f) => f.startsWith(`${FE}/`) && !f.includes("/e2e/") && /\.test\.tsx?$/.test(f))
    .filter((f) => { const t = read(root, f); return isTreeTest(t) || names.test(t) || changed.includes(f); }).map((f) => f.slice(FE.length + 1));
  const srvTests = files.filter((f) => /^server\/tests\/.*\.test\.js$/.test(f) && !/\/(e2e|integration)\//.test(f))
    .filter((f) => names.test(read(root, f)) || changed.includes(f)).map((f) => f.slice(7));

  console.log(`\n${changed.length} changed files; ${feTests.length} frontend and ${srvTests.length} server test files apply`);
  const results = [];
  const needs = feTests.flatMap((f) => borrowed(`${FE}/${f}`, (x) => read(root, x)).map((why) => `  ${f} needs ${why}`));
  if (needs.length) { results.push({ ok: false }); console.log(`FAIL frontend tests that need a package only the server has\n${needs.join("\n")}`); }
  const step = async (...jobs) => { for (const r of await Promise.all(jobs.filter(Boolean))) { results.push(r); console.log(`${r.ok ? "ok  " : "FAIL"} ${r.name} (${r.s}s)${r.ok ? "" : `\n${gist(r.out)}`}`); } };
  // Light work first. Types take minutes on one core, so the tests run beside them, one set after the other.
  await step(
    feCode.length && run("frontend lint", fe, "npx", ["eslint", "--quiet", "--no-warn-ignored", ...feCode]),
    srvCode.length && run("server lint", srv, "npx", ["eslint", "--max-warnings=0", "--no-warn-ignored", ...srvCode]),
    run("counted facts in docs", root, "node", ["scripts/check-doc-claims-all.mjs", "--ci"]),
  );
  const tests = async () => {
    await step(run("site-wide rules and this app's tests", fe, "npx", ["vitest", "run", "--maxWorkers=2", ...feTests]));
    if (srvTests.length) await step(run("server tests that name this app", srv, "node", ["--test", "--test-concurrency=2", "--import=./tests/preload/no-egress.mjs", "--test-timeout=300000", ...srvTests], { NODE_ENV: "test" }));
  };
  await Promise.all([tests(), feCode.length ? step(run("types", fe, "npx", ["tsc", "--noEmit"], { NODE_OPTIONS: "--max-old-space-size=8192" })) : null]);
  const bad = results.filter((r) => !r.ok).length;
  console.log(bad || missing.length ? `\nNot ready: ${bad} failing, ${missing.length} not wired.` : "\nReady to push. Walk it in a browser first if you haven't.");
  return !bad && !missing.length;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, lens] = process.argv.slice(2);
  const opt = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
  const known = /^[a-z0-9-]+$/.test(lens || "") && existsSync(path.join(ROOT, FE, "app/lenses", lens)), domain = opt("--domain", lens), identity = opt("--identity", "");
  if (cmd === "looks") console.log(looksOf(read(ROOT, "docs/IDENTITY_REGISTRY.md")).join("\n"));
  else if (!["brief", "start", "check"].includes(cmd) || !known || !/^[\w-]+$/.test(domain) || (cmd === "start" && !identity)) {
    console.error(`usage: node scripts/redesign.mjs looks | brief <lens> | start <lens> --identity "The …" | check <lens> [--quick] [--base <ref>]${lens && !known ? `\nno lens called "${lens}" in ${FE}/app/lenses (${readdirSync(path.join(ROOT, FE, "app/lenses")).length} there)` : ""}`);
    process.exitCode = 2;
  } else if (cmd === "brief") brief(ROOT, lens, domain);
  else if (cmd === "start") start(ROOT, lens, domain, identity);
  else process.exitCode = (await check(ROOT, lens, { quick: process.argv.includes("--quick"), base: opt("--base", "origin/main") })) ? 0 : 1;
}
