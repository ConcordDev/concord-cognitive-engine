// The check-spec format and its runner (scripts/walk/check-spec.mjs, run-check.mjs).
// Every expectation kind is proved both ways against a small local site: it passes when
// the page is right and fails, with the reason, when the page is wrong.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { validateSpec } from "../../scripts/walk/check-spec.mjs";
import { runSpec, credentialsFor, launchBrowser, findFallbackBrowser, FALLBACK_BROWSERS } from "../../scripts/walk/run-check.mjs";

const PAGES = {
  "/good": `<!doctype html><html><body style="margin:0;background:#fff">
    <h1>Calendar</h1>
    <p id="body" style="color:#222">Readable text</p>
    <label>Title <input id="t"></label>
    <button onclick="document.getElementById('saved').hidden=false">Save</button>
    <p id="saved" hidden>Saved</p>
    <a download="week.ics" href="data:text/calendar,BEGIN%3AVCALENDAR%0ADTSTART%3A20421112T190000Z%0AEND%3AVCALENDAR">Export</a>
    <button onclick="const d=document.getElementById('dlg');d.showModal();document.getElementById('in').focus()">Open dialog</button>
    <dialog id="dlg" aria-label="Edit event"><input id="in" aria-label="Event name"><button>Done</button></dialog>
    <ul><li>a</li><li>b</li><li>c</li></ul>
  </body></html>`,
  "/covered": `<!doctype html><html><body style="margin:0">
    <button style="position:absolute;top:10px;left:10px">Checkout</button>
    <div id="fab" aria-label="Ask the agent" style="position:fixed;inset:0 0 auto 0;height:80px;background:#000"></div>
  </body></html>`,
  "/splash": `<!doctype html><html><body style="margin:0">
    <button style="margin:20px">Start</button>
    <div id="splash" style="position:fixed;inset:0;background:#123"></div>
    <script>setTimeout(() => document.getElementById("splash").remove(), 600)</script>
  </body></html>`,
  "/consent": `<!doctype html><html><body style="margin:0">
    <p>Lens body</p>
    <div id="notice" style="position:fixed;inset:auto 0 0 0;height:80px;background:#000" hidden>Cookie Notice</div>
    <script>if (!localStorage.getItem("concord_cookie_consent")) document.getElementById("notice").hidden = false;</script>
  </body></html>`,
  "/late-export": `<!doctype html><html><body>
    <button onclick="setTimeout(() => { const a = document.createElement('a'); a.download = 'rows.json'; a.href = 'data:application/json,%5B%7B%22title%22%3A%22late%20row%22%7D%5D'; document.body.append(a); a.click(); }, 400)">Export</button>
  </body></html>`,
  "/bad": `<!doctype html><html><body style="margin:0;background:#fff">
    <p id="faint" style="color:#ddd">Faint text</p>
    <div data-testid="wide" style="width:600px;height:10px;background:#eee"></div>
    <button onclick="document.getElementById('dlg').showModal()">Open dialog</button>
    <dialog id="dlg" aria-label="Edit event"><button>Done</button></dialog>
    <a href="data:text/plain,nothing" download="notes.txt">Export</a>
    <script>console.error("boom: failed to load events")</script>
  </body></html>`,
  // One row per click, or two after a delay (the double-create the docs walk found).
  "/rows": `<!doctype html><html><body>
    <ul id="l"><li>row</li><li>row</li></ul>
    <button onclick="const l=document.getElementById('l');l.append(Object.assign(document.createElement('li'),{textContent:'row'}))">Add one</button>
    <button onclick="const l=document.getElementById('l');const mk=()=>l.append(Object.assign(document.createElement('li'),{textContent:'row'}));mk();setTimeout(mk,300)">Add twice</button>
  </body></html>`,
  // Remove asks a native confirm(); only an OK removes the row.
  "/confirm": `<!doctype html><html><body>
    <ul><li id="unit">Engine 9</li></ul>
    <button onclick="if (confirm('Remove Engine 9?')) document.getElementById('unit').remove()">Remove</button>
  </body></html>`,
};
let server, base, browser;
let signIns = 0;
before(async () => {
  server = http.createServer((req, res) => {
    if (req.url === "/favicon.ico") { res.writeHead(204); return res.end(); } // the real site has one; a 404 here is a real console error
    if (req.url === "/api/auth/login" && req.method === "POST") { signIns++; res.writeHead(200, { "content-type": "application/json", "set-cookie": "walk_session=s1; Path=/; HttpOnly" }); return res.end("{\"ok\":true}"); }
    if (req.url === "/whoami") { const me = /walk_session=s1/.test(req.headers.cookie || ""); res.writeHead(200, { "content-type": "text/html" }); return res.end(`<!doctype html><p>${me ? "signed in" : "guest"}</p>`); }
    const p = PAGES[req.url.split("?")[0]];
    if (!p) { res.writeHead(404, { "content-type": "text/plain" }); return res.end("not found"); }
    res.writeHead(200, { "content-type": "text/html" }); res.end(p);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await launchBrowser();
});
after(async () => { await browser?.close(); server?.close(); });

const spec = (over) => ({ id: "CS-calendar-test", lens: "calendar", why: "a check written the fixed way", path: "/good", account: "anon", viewport: "desktop", steps: [], expect: [{ noConsoleErrors: {} }], ...over });
const run = (s) => runSpec(s, { browser, base });

test("the format refuses what it cannot run, and says why", () => {
  const cases = [
    [{ ...spec(), extra: 1 }, /spec.extra: not allowed/],
    [spec({ id: "calendar-x" }), /CS-<lens>-<slug>/],
    [spec({ id: "CS-mail-x" }), /must start with CS-<lens>-/],
    [spec({ account: "root" }), /spec.account/],
    [spec({ viewport: "tablet" }), /spec.viewport/],
    [spec({ path: "lenses/calendar" }), /starting with \//],
    [spec({ why: "ok" }), /say what you expected/],
    [spec({ expect: [] }), /at least one expectation/],
    [spec({ steps: [{ do: "hover", target: { text: "x" } }] }), /steps\[0\].do/],
    [spec({ steps: [{ do: "click", target: { css: ".btn" } }] }), /css: not a target key/],
    [spec({ steps: [{ do: "click", target: { role: "button", text: "Save" } }] }), /exactly one of role, label, text, testId/],
    [spec({ expect: [{ visible: { target: { text: "x" } }, url: { matches: "x" } }] }), /exactly one of/],
    [spec({ expect: [{ text: { target: { text: "x" } } }] }), /exactly one of equals, contains, matches/],
    [spec({ expect: [{ url: { matches: "(" } }] }), /not a valid regex/],
    [spec({ expect: [{ count: { target: { text: "x" } } }] }), /eq, min or max/],
  ];
  for (const [s, re] of cases) { const v = validateSpec(s); assert.equal(v.ok, false, JSON.stringify(s)); assert.match(v.errors.join(" | "), re); }
  assert.equal(validateSpec(spec()).ok, true);
});

test("accounts come only from the environment; a missing one is an ERROR, never a pass", async () => {
  assert.equal(credentialsFor("anon", {}), null);
  assert.match(credentialsFor("member", {}).missing, /CONCORD_WALK_MEMBER_USER/);
  assert.deepEqual(credentialsFor("admin", { CONCORD_WALK_ADMIN_USER: "a", CONCORD_WALK_ADMIN_PASS: "b" }), { user: "a", pass: "b" });
  const r = await runSpec(spec({ account: "member" }), { browser, base, env: {} });
  assert.equal(r.verdict, "ERROR");
  assert.match(r.error, /no credentials for account "member"/);
});

test("a correct page passes every kind of expectation", async () => {
  const r = await run(spec({
    steps: [{ do: "fill", target: { label: "Title" }, value: "Standup" }, { do: "click", target: { role: "button", name: "Save" } }, { do: "click", target: { role: "link", name: "Export" } }],
    expect: [
      { visible: { target: { text: "Saved" } } },
      { text: { target: { role: "heading", name: "Calendar" }, equals: "Calendar" } },
      { count: { target: { role: "listitem" }, eq: 3 } },
      { url: { matches: "/good$" } },
      { download: { ext: ".ics", contains: "DTSTART:20421112T190000Z" } },
      { noHorizontalScroll: {} },
      { contrast: { target: { text: "Readable text" }, min: 4.5 } },
      { noConsoleErrors: {} },
      { status: { path: "/does-not-exist", eq: 404 } },
    ],
  }));
  assert.equal(r.verdict, "PASS", JSON.stringify(r.expect.filter((e) => !e.ok)));
  // WCAG by hand: L(#222) = ((34/255 + 0.055) / 1.055)^2.4 = 0.01600; (1 + 0.05) / (0.01600 + 0.05) = 15.91
  assert.match(r.expect.find((e) => e.kind === "contrast").detail, /^15\.91:1/);
});

test("a dialog that takes focus passes focusInside; one that does not, fails", async () => {
  const good = await run(spec({ steps: [{ do: "click", target: { role: "button", name: "Open dialog" } }], expect: [{ focusInside: { target: { role: "dialog", name: "Edit event" } } }] }));
  assert.equal(good.verdict, "PASS", JSON.stringify(good.expect));
  const bad = await run(spec({ path: "/bad", steps: [{ do: "click", target: { role: "button", name: "Open dialog" } }, { do: "press", key: "Tab" }, { do: "press", key: "Tab" }, { do: "press", key: "Escape" }], expect: [{ focusInside: { target: { role: "dialog", name: "Edit event" } } }] }));
  assert.equal(bad.verdict, "FAIL");
});

test("a wrong page fails each expectation with its reason", async () => {
  const r = await runSpec(spec({
    path: "/bad", viewport: "mobile",
    steps: [{ do: "click", target: { role: "link", name: "Export" } }],
    expect: [
      { noHorizontalScroll: {} },
      { contrast: { target: { text: "Faint text" }, min: 4.5 } },
      { noConsoleErrors: {} },
      { download: { ext: ".ics" } },
      { visible: { target: { text: "Saved" } } },
      { status: { path: "/bad", eq: 404 } },
    ],
  }), { browser, base });
  assert.equal(r.verdict, "FAIL");
  const d = Object.fromEntries(r.expect.map((e) => [e.kind, e]));
  assert.ok(!d.noHorizontalScroll.ok); assert.match(d.noHorizontalScroll.detail, /page 600px in a 390px viewport; wider: div\[data-testid=wide\]/);
  assert.ok(!d.contrast.ok); assert.match(d.contrast.detail, /^1\.\d+:1/, "#ddd on white is about 1.4:1");
  assert.ok(!d.noConsoleErrors.ok); assert.match(d.noConsoleErrors.detail, /boom: failed to load events/);
  assert.ok(!d.download.ok); assert.equal(d.download.detail, "notes.txt");
  assert.ok(!d.visible.ok); assert.match(d.visible.detail, /text "Saved" not visible/);
  assert.ok(!d.status.ok); assert.equal(d.status.detail, "HTTP 200");
});

test("visible means a person can see it: a cover that stays fails with what covers it; one that clears (a splash) is waited out", async () => {
  const covered = await run(spec({ path: "/covered", expect: [{ visible: { target: { role: "button", name: "Checkout" } } }] }));
  assert.equal(covered.verdict, "FAIL");
  assert.match(covered.expect[0].detail, /button "Checkout" is covered by div#fab\[aria-label="Ask the agent"\]/);
  const splash = await run(spec({ path: "/splash", expect: [{ visible: { target: { role: "button", name: "Start" } } }] }));
  assert.equal(splash.verdict, "PASS", JSON.stringify(splash.expect));
});

test("a step that cannot be done is a FAIL with the step named, and nothing after it is claimed", async () => {
  const r = await run(spec({ steps: [{ do: "click", target: { role: "button", name: "Delete forever" } }], expect: [{ noConsoleErrors: {} }] }));
  assert.equal(r.verdict, "FAIL");
  assert.match(r.error, /step 0 \(click\) could not be done/);
  assert.equal(r.expect[0].ok, false);
  assert.match(r.expect[0].detail, /not checked: a step failed/);
});

test("the result is a walker record (type check_result) the ingest reads", async () => {
  const r = await run(spec());
  for (const k of ["type", "id", "lens", "verdict", "why", "base", "path", "account", "viewport", "steps", "expect", "consoleErrors", "startedAt", "durationMs"]) assert.ok(k in r, k);
  assert.equal(r.type, "check_result");
});

test("a run signs each account in once and reuses the session (the site counts every sign-in)", async () => {
  const env = { CONCORD_WALK_MEMBER_USER: "walker@example.test", CONCORD_WALK_MEMBER_PASS: "pw" };
  const s = spec({ account: "member", path: "/whoami", expect: [{ visible: { target: { text: "signed in" } } }] });
  signIns = 0;
  const sessions = new Map();
  for (let i = 0; i < 3; i++) assert.equal((await runSpec(s, { browser, base, env, sessions })).verdict, "PASS", `spec ${i} runs signed in`);
  assert.equal(signIns, 1, "one sign-in for three specs");
  signIns = 0;
  await runSpec(s, { browser, base, env });
  await runSpec(s, { browser, base, env });
  assert.equal(signIns, 2, "without a session map each spec signs in, as before");
});

test("a folder of specs includes its sub-folders", async () => {
  const { loadSpecs } = await import("../../scripts/walk/run-check.mjs");
  const fsm = await import("node:fs"); const os = await import("node:os"); const pathm = await import("node:path");
  const root = fsm.mkdtempSync(pathm.join(os.tmpdir(), "walk-specs-"));
  try {
    fsm.mkdirSync(pathm.join(root, "fashion")); fsm.mkdirSync(pathm.join(root, "law"));
    fsm.writeFileSync(pathm.join(root, "fashion", "CS-fashion-a.json"), "{}");
    fsm.writeFileSync(pathm.join(root, "law", "CS-law-a.json"), "{}");
    fsm.writeFileSync(pathm.join(root, "README.md"), "not a spec");
    assert.deepEqual(loadSpecs(root).map((x) => pathm.relative(root, x.file)), ["fashion/CS-fashion-a.json", "law/CS-law-a.json"]);
  } finally { fsm.rmSync(root, { recursive: true, force: true }); }
});

test("checks run as a returning visitor who answered the cookie notice, unless asked for a fresh one", async () => {
  const s = spec({ path: "/consent", expect: [{ hidden: { target: { text: "Cookie Notice" } } }] });
  assert.equal((await run(s)).verdict, "PASS", "the site-wide notice doesn't sit over the lens");
  assert.equal((await runSpec(s, { browser, base, freshVisitor: true })).verdict, "FAIL", "a fresh visitor still sees it");
});

test("an export that saves its file a moment after the click is still seen", async () => {
  const s = spec({ path: "/late-export", steps: [{ do: "click", target: { role: "button", name: "Export" } }], expect: [{ download: { ext: ".json", contains: "late row" } }] });
  const r = await run(s);
  assert.equal(r.verdict, "PASS", JSON.stringify(r.expect));
});

test("countChange measures the change from before the steps, and a double create fails", async () => {
  const target = { role: "listitem" };
  const one = await run(spec({ path: "/rows", steps: [{ do: "click", target: { role: "button", name: "Add one" } }], expect: [{ countChange: { target, by: 1 } }] }));
  assert.equal(one.verdict, "PASS", JSON.stringify(one.expect));
  assert.match(one.expect[0].detail, /count 2 -> 3/);
  // +1 shows for 300 ms before the second row lands: the check must not pass on the first look.
  const two = await run(spec({ path: "/rows", steps: [{ do: "click", target: { role: "button", name: "Add twice" } }], expect: [{ countChange: { target, by: 1 } }] }));
  assert.equal(two.verdict, "FAIL", JSON.stringify(two.expect));
  assert.match(two.expect[0].detail, /count 2 -> 4/);
});

test("dialog accept answers a native confirm; an unarmed confirm is dismissed and the check sees it", async () => {
  const gone = { hidden: { target: { text: "Engine 9" } } };
  const ok = await run(spec({ path: "/confirm", steps: [{ do: "dialog", action: "accept" }, { do: "click", target: { role: "button", name: "Remove" } }], expect: [gone] }));
  assert.equal(ok.verdict, "PASS", JSON.stringify(ok.expect));
  assert.equal(ok.dialogs?.[0]?.answered, "accept");
  const unarmed = await run(spec({ path: "/confirm", steps: [{ do: "click", target: { role: "button", name: "Remove" } }], expect: [gone] }));
  assert.equal(unarmed.verdict, "FAIL");
  assert.equal(unarmed.dialogs?.[0]?.answered, "dismiss (unarmed)");
});

test("the format checks the new kinds", () => {
  assert.equal(validateSpec(spec({ steps: [{ do: "dialog", action: "accept" }], expect: [{ countChange: { target: { role: "listitem" }, by: 1 } }] })).ok, true);
  assert.equal(validateSpec(spec({ steps: [{ do: "dialog", action: "ok" }] })).ok, false);
  assert.equal(validateSpec(spec({ expect: [{ countChange: { target: { role: "listitem" } } }] })).ok, false);
});

test("without Playwright's pinned build, the walker falls back to a preinstalled browser (CI runners ship system Chrome)", () => {
  // Nothing installed → no fallback; the launch error stands.
  assert.equal(findFallbackBrowser(() => false), null);
  // Only system Chrome (a GitHub ubuntu runner): it is used.
  assert.equal(findFallbackBrowser((p) => p === "/usr/bin/google-chrome"), "/usr/bin/google-chrome");
  // The cloud-session browser wins when both exist.
  assert.equal(findFallbackBrowser(() => true), FALLBACK_BROWSERS[0]);
  assert.equal(FALLBACK_BROWSERS[0], "/opt/pw-browsers/chromium");
});
