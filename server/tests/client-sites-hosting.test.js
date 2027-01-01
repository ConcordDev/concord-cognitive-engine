// deploy/client-sites: what may go online, switching versions in one step, backups that are
// read back, and a watcher that speaks up once when a site goes down and once when it returns.
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const DIR = path.join(import.meta.dirname, "../../deploy/client-sites");
const run = promisify(execFile);
const home = fs.mkdtempSync(path.join(os.tmpdir(), "client-sites-"));
const root = path.join(home, "sites");
const env = { PATH: process.env.PATH, PYTHONDONTWRITEBYTECODE: "1", CLIENT_SITES_DIR: root, CLIENT_SITES_BACKUP: path.join(home, "backups") };
/** Run a tool; its words either way, and whether it worked. */
const tool = (file, args, more = {}) => run("python3", [path.join(DIR, file), ...args], { env: { ...env, ...more } })
  .then((r) => ({ ok: true, out: r.stdout }), (e) => ({ ok: false, out: `${e.stdout}${e.stderr}` }));
const sites = (...args) => tool("sites.py", args);

const page = (title = "Shine Detailing", body = "<h1>Hi</h1>") => `<!doctype html><title>${title}</title><link rel="stylesheet" href="site.css">${body}<script src="site.js"></script><script async src="https://concord-os.org/embed/chat.js" data-shop="shine"></script>`;
function folder(files) {
  const dir = fs.mkdtempSync(path.join(home, "in-"));
  for (const [name, text] of Object.entries({ "index.html": page(), ...files })) {
    if (text === null) continue;
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  return dir;
}
const shown = (address) => fs.readFileSync(path.join(root, address, "live/index.html"), "utf8");
after(() => fs.rmSync(home, { recursive: true, force: true }));

describe("putting a site online", () => {
  it("puts it live, updates it, goes back, takes it off and brings it back", async () => {
    assert.match((await sites("put", folder({ "site.css": "a{}", "photos/a.jpg": "x" }), "https://www.Shine.example/")).out, /shine\.example is ready: 3 files/);
    await sites("put", folder({ "index.html": page("Second") }), "shine.example");
    assert.match(shown("shine.example"), /Second/);
    assert.equal(fs.existsSync(path.join(root, "shine.example/live/site.css")), false, "nothing left over from the version before");
    assert.ok((await sites("back", "shine.example")).ok); assert.match(shown("shine.example"), /Shine Detailing/);
    assert.match((await sites("back", "shine.example")).out, /no older version/);
    assert.ok((await sites("off", "shine.example")).ok);
    assert.equal(fs.existsSync(path.join(root, "shine.example/live")), false);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, "sites.json"))), {});
    assert.ok((await sites("on", "shine.example")).ok); assert.match(shown("shine.example"), /Second/);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, "sites.json"))), { "shine.example": { title: "Second" } });
  });

  it("refuses what would break or doesn't belong, says all of it, and leaves the live site alone", async () => {
    const dir = folder({
      "index.html": page("x", '<script>1</script><script src="https://evil.example/a.js"></script><style>a{}</style><form></form><b onclick="x()">'),
      "run.php": "x", ".env": "x", "a b.html": page(), "untitled.html": "<p>hi",
    });
    fs.symlinkSync("/etc/passwd", path.join(dir, "link.txt")); fs.symlinkSync("/etc", path.join(dir, "etc"));
    const r = await sites("put", dir, "shine.example");
    assert.equal(r.ok, false);
    for (const said of [/Nothing was changed/, /script written inside/, /another site won't load: https:\/\/evil/, /styles written inside/, /form can't send/, /on\.\.\. attribute/, /run\.php/, /\.env/, /a b\.html/, /untitled\.html: has no title/, /not a plain file: link\.txt/, /folder not allowed: etc/]) assert.match(r.out, said);
    assert.match(shown("shine.example"), /Second/);
    assert.match((await sites("put", folder({ "index.html": null }), "shine.example")).out, /no index\.html/);
    assert.match((await sites("put", folder({ "big.jpg": Buffer.alloc(8_000_001) }), "shine.example")).out, /too big for a phone/);
  });

  it("takes only a real web address, so a site can't land anywhere else", async () => {
    const dir = folder({});
    for (const bad of ["../etc", "/tmp/x", "localhost", "a", "x..example", ".example", "a.example/b", "-a.example", "a_b.example", "1.2.3.4", ""]) {
      const r = await sites("put", dir, bad);
      assert.equal(r.ok, false, bad); assert.match(r.out, /isn't a web address/, bad);
    }
    assert.deepEqual(fs.readdirSync(root).filter((n) => !n.startsWith(".")).sort(), ["shine.example", "sites.json"]);
  });

  it("keeps the last five versions", async () => {
    const dir = folder({});
    for (let i = 0; i < 7; i++) assert.ok((await sites("put", dir, "many.example")).ok);
    assert.equal(fs.readdirSync(path.join(root, "many.example/v")).length, 5);
    assert.ok(shown("many.example"));
  });

  it("makes a backup that opens and holds every file", async () => {
    const r = await sites("backup");
    assert.match(r.out, /Backed up 2 sites, \d+ files, and read every one back/);
    const [name] = fs.readdirSync(env.CLIENT_SITES_BACKUP);
    const to = path.join(home, "restored"); fs.mkdirSync(to);
    await run("tar", ["-xzf", path.join(env.CLIENT_SITES_BACKUP, name), "-C", to]);
    assert.equal(fs.readFileSync(path.join(to, "shine.example/live/index.html"), "utf8"), shown("shine.example"));
    assert.equal(fs.statSync(path.join(env.CLIENT_SITES_BACKUP)).mode & 0o077, 0, "only its owner can open the folder");
  });

  it("copies to the second machine, dropping what is gone and keeping what the watcher remembers", async () => {
    // Stands in for ssh: leaves out the machine's name and runs the command here.
    const ssh = path.join(home, "ssh.sh"); fs.writeFileSync(ssh, '#!/bin/sh\nshift\nexec sh -c "$*"\n', { mode: 0o755 });
    const second = path.join(home, "second"); fs.mkdirSync(path.join(second, "gone.example"), { recursive: true });
    fs.writeFileSync(path.join(second, ".watch.json"), '{"a":1}');
    const r = await tool("sites.py", ["copy"], { CLIENT_SITES_COPY: `second:${second}`, RSYNC_RSH: ssh });
    assert.match(r.out, /Copied 2 sites/);
    assert.deepEqual(fs.readdirSync(second).sort(), [".watch.json", "many.example", "shine.example", "sites.json"]);
    assert.equal(fs.readFileSync(path.join(second, "shine.example/live/index.html"), "utf8"), shown("shine.example"));
    assert.match((await sites("copy")).out, /Set CLIENT_SITES_COPY/);
  });
});

describe("the watcher", () => {
  const list = path.join(home, "list.json"), state = path.join(home, "state.json");
  const answer = {}; let server, said, telegramUp = true, more;
  before(async () => {
    said = [];
    server = http.createServer((req, res) => {
      if (req.url.startsWith("/bot")) {
        let raw = ""; req.on("data", (c) => { raw += c; }); req.on("end", () => { if (telegramUp) said.push(JSON.parse(raw).text); res.statusCode = telegramUp ? 200 : 500; res.end("{}"); });
        return;
      }
      if (req.url === "/control") return res.end("ok");
      const a = answer[req.headers.host];
      if (a === undefined) return req.socket.destroy();
      if (typeof a === "number") { res.statusCode = a; return res.end(); }
      return res.end(`<title>${a}</title>`);
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const at = `http://127.0.0.1:${server.address().port}`;
    more = { WATCH_VIA: at, WATCH_CONTROL: `${at}/control`, WATCH_TELEGRAM: at, WATCH_STATE: state, WATCH_BOT_TOKEN: "t", WATCH_CHAT_ID: "1" };
    fs.writeFileSync(list, JSON.stringify(Object.fromEntries(["a.example", "b.example", "c.example"].map((a) => [a, { title: `Bo & Co ${a[0]}` }]))));
  });
  after(() => { server.close(); server.closeAllConnections(); });
  const all = (v) => { for (const a of ["a", "b", "c"]) answer[`${a}.example`] = v ?? `Bo &amp; Co ${a}`; };
  const look = async (times = 1) => { said.length = 0; for (let i = 0; i < times; i++) await tool("watch.py", [list], more); return [...said]; };

  it("says nothing while all is well, or after a single miss", async () => {
    all(); assert.deepEqual(await look(2), []);
    answer["b.example"] = 502; assert.deepEqual(await look(), []);
    all(); assert.deepEqual(await look(), []);
  });
  it("says a site is down once, and that it is back once", async () => {
    answer["b.example"] = 502; assert.deepEqual(await look(4), ["b.example is down: error 502."]);
    all(); assert.match((await look(3)).join("|"), /^b\.example is back up\. It was down about \d+ minutes\.$/);
  });
  it("notices a parked page or someone else's page", async () => {
    answer["a.example"] = "This domain is for sale"; assert.deepEqual(await look(2), ["a.example is down: a different page is showing."]);
    all(); await look();
  });
  it("sends one message when everything is down, not one for each", async () => {
    for (const a of Object.keys(answer)) delete answer[a];
    assert.match((await look(3)).join("|"), /^All 3 client websites are down\./);
    all(); assert.equal((await look(2)).length, 1);
  });
  it("tries again when Telegram didn't get it", async () => {
    answer["c.example"] = 500; telegramUp = false; await look(2); telegramUp = true;
    assert.deepEqual(await look(2), ["c.example is down: error 500."]);
    all(); await look();
  });
  it("blames nobody when its own internet is down", async () => {
    for (const a of Object.keys(answer)) delete answer[a];
    said.length = 0;
    for (let i = 0; i < 3; i++) assert.match((await tool("watch.py", [list], { ...more, WATCH_CONTROL: "http://127.0.0.1:1/" })).out, /own internet is down/);
    assert.deepEqual(said, []);
  });
});
