#!/usr/bin/env python3
"""Put client websites online, take them back a step, copy them and back them up.

  sites.py put FOLDER ADDRESS   check a finished site and make it live
  sites.py back ADDRESS         go back to the version before
  sites.py off ADDRESS          take it offline (files are kept)
  sites.py on ADDRESS           bring it back
  sites.py list                 what is live
  sites.py copy                 copy everything to the second machine
  sites.py backup               one dated archive of everything, read back to prove it is whole

Settings come from the environment or the .env file beside this script:
  CLIENT_SITES_DIR    where the sites live
  CLIENT_SITES_COPY   second machine, like me@other:/path (optional)
  CLIENT_SITES_BACKUP folder for nightly archives
Needs only Python 3, and rsync for "copy".
"""
import datetime, fcntl, hashlib, json, os, re, shutil, subprocess, sys, tarfile
from html.parser import HTMLParser

KEEP_VERSIONS, KEEP_BACKUPS = 5, 30
MAX_FILES, MAX_FILE, MAX_ALL = 300, 8_000_000, 80_000_000
TYPES = {"html", "css", "js", "jpg", "jpeg", "png", "webp", "avif", "gif", "svg", "ico", "woff2", "txt", "xml", "pdf", "webmanifest"}
ADDRESS = re.compile(r"(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}")
SCRIPTS_FROM = "https://concord-os.org/"


class Stop(Exception):
    pass


def settings():
    env = {}
    beside = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env")
    if os.path.isfile(beside):
        with open(beside, encoding="utf-8") as f:
            for line in f:
                k, eq, v = line.strip().partition("=")
                if eq and not k.startswith("#"):
                    env[k.strip()] = v.strip().strip("\"'")
    return {**env, **{k: v for k, v in os.environ.items() if k.startswith("CLIENT_SITES_")}}


def address_of(raw):
    a = re.sub(r"^https?://", "", raw.strip().lower()).rstrip("/")
    a = a[4:] if a.startswith("www.") else a
    if not ADDRESS.fullmatch(a):
        raise Stop(f"{raw} isn't a web address. Use something like shinedetailing.com")
    return a


class Page(HTMLParser):
    """What a page would load or ask for that this hosting won't allow."""

    def __init__(self):
        super().__init__()
        self.problems, self.title, self._in = [], "", ""

    def handle_starttag(self, tag, attrs):
        a = {k: v or "" for k, v in attrs}
        self._in = tag
        if tag == "script":
            src = a.get("src", "")
            outside = re.match(r"(?:https?:)?//", src)
            if outside and not src.startswith(SCRIPTS_FROM):
                self.problems.append(f"a script from another site won't load: {src[:120]}")
            if not src and a.get("type", "") not in ("application/ld+json", "application/json"):
                self.problems.append("a script written inside the page won't run. Put it in its own .js file")
        if tag == "style":
            self.problems.append("styles written inside the page won't apply. Put them in a .css file")
        if tag == "link" and "stylesheet" in a.get("rel", "") and re.match(r"(?:https?:)?//", a.get("href", "")):
            self.problems.append(f"styles from another site won't load: {a['href'][:120]}")
        if tag == "form" or (tag == "input" and a.get("type") in ("password", "email", "tel")):
            self.problems.append("a form can't send anything from a plain website. Use the chat or the booking page")
        if any(k.startswith("on") for k in a):
            self.problems.append(f"an on... attribute on <{tag}> won't run")

    def handle_data(self, data):
        if self._in == "title" and not self.title:
            self.title = " ".join(data.split())[:200]

    def handle_endtag(self, _tag):
        self._in = ""


def read_page(path):
    with open(path, encoding="utf-8") as f:
        p = Page()
        p.feed(f.read())
    return p


def check(folder):
    """Every file that will go online, or Stop with everything that needs fixing."""
    folder = os.path.abspath(folder)
    if not os.path.isfile(os.path.join(folder, "index.html")):
        raise Stop("That folder has no index.html. Point to the finished site folder.")
    files, problems, total = [], [], 0
    for base, dirs, names in os.walk(folder):
        for d in list(dirs):
            if os.path.islink(os.path.join(base, d)) or not re.fullmatch(r"[A-Za-z0-9_-][A-Za-z0-9._-]*", d):
                problems.append(f"folder not allowed: {os.path.relpath(os.path.join(base, d), folder)}")
                dirs.remove(d)
        for n in names:
            full = os.path.join(base, n)
            rel = os.path.relpath(full, folder)
            if os.path.islink(full) or not os.path.isfile(full):
                problems.append(f"not a plain file: {rel}")
            elif not re.fullmatch(r"[A-Za-z0-9_-][A-Za-z0-9._-]*", n) or n.rsplit(".", 1)[-1].lower() not in TYPES:
                problems.append(f"this kind of file can't go on a website: {rel}")
            else:
                size = os.path.getsize(full)
                total += size
                if size > MAX_FILE:
                    problems.append(f"too big for a phone to load ({size // 1_000_000} MB): {rel}")
                files.append(rel)
                if n.lower().endswith(".html"):
                    try:
                        page = read_page(full)
                    except UnicodeDecodeError:
                        problems.append(f"{rel} isn't saved as UTF-8 text")
                        continue
                    problems += [f"{rel}: {p}" for p in dict.fromkeys(page.problems)]
                    if not page.title:
                        problems.append(f"{rel}: has no title")
    if len(files) > MAX_FILES:
        problems.append(f"{len(files)} files is too many. The most is {MAX_FILES}.")
    if total > MAX_ALL:
        problems.append(f"{total // 1_000_000} MB is too much. The most is {MAX_ALL // 1_000_000} MB.")
    if problems:
        raise Stop("Nothing was changed. Fix these first:\n" + "\n".join("- " + p for p in problems))
    return folder, sorted(files)


def point(site, version):
    """Switch the live link in one step, so nobody ever sees half a site."""
    new = os.path.join(site, ".live.new")
    if os.path.lexists(new):
        os.unlink(new)
    os.symlink(os.path.join("v", version), new)
    os.replace(new, os.path.join(site, "live"))


def versions(site):
    v = os.path.join(site, "v")
    return sorted(d for d in os.listdir(v) if re.fullmatch(r"\d{8}-\d{6}-\d{3}", d)) if os.path.isdir(v) else []


def live(site):
    link = os.path.join(site, "live")
    return os.path.basename(os.readlink(link)) if os.path.islink(link) else None


def sites(root):
    return sorted(a for a in os.listdir(root) if ADDRESS.fullmatch(a) and versions(os.path.join(root, a)))


def write_list(root):
    """The list the watcher reads: each live address and its page title."""
    out = {}
    for a in sites(root):
        if live(os.path.join(root, a)):
            out[a] = {"title": read_page(os.path.join(root, a, "live", "index.html")).title}
    tmp = os.path.join(root, ".sites.json.new")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=1, ensure_ascii=False)
    os.replace(tmp, os.path.join(root, "sites.json"))


def put(root, folder, raw):
    a = address_of(raw)
    folder, files = check(folder)
    site = os.path.join(root, a)
    now = datetime.datetime.now(datetime.timezone.utc)
    version = now.strftime("%Y%m%d-%H%M%S-") + f"{now.microsecond // 1000:03d}"
    target = os.path.join(site, "v", version)
    try:
        for rel in files:
            to = os.path.join(target, rel)
            os.makedirs(os.path.dirname(to), mode=0o755, exist_ok=True)
            shutil.copyfile(os.path.join(folder, rel), to)
            os.chmod(to, 0o644)
    except OSError:
        shutil.rmtree(target, ignore_errors=True)
        raise
    point(site, version)
    for old in versions(site)[:-KEEP_VERSIONS]:
        if old != live(site):
            shutil.rmtree(os.path.join(site, "v", old))
    write_list(root)
    return f"{a} is ready: {len(files)} files. Open https://{a} on a phone and tap every button."


def back(root, raw):
    a = address_of(raw)
    site = os.path.join(root, a)
    now = live(site)
    older = [v for v in versions(site) if now and v < now]
    if not older:
        raise Stop(f"{a} has no older version to go back to.")
    point(site, older[-1])
    write_list(root)
    return f"{a} is back on the version from {older[-1][:8]}. Run \"back\" again to go further, or \"on\" for the newest."


def off(root, raw):
    a = address_of(raw)
    link = os.path.join(root, a, "live")
    if not os.path.islink(link):
        raise Stop(f"{a} isn't live.")
    os.unlink(link)
    write_list(root)
    return f"{a} is offline. Its files are kept. Cloudflare may show the old page for a few minutes."


def on(root, raw):
    a = address_of(raw)
    have = versions(os.path.join(root, a))
    if not have:
        raise Stop(f"There is no site for {a}.")
    point(os.path.join(root, a), have[-1])
    write_list(root)
    return f"{a} is live on its newest version."


def show(root):
    rows = [f"{a}: {'live, version ' + live(os.path.join(root, a)) if live(os.path.join(root, a)) else 'offline'}" for a in sites(root)]
    return "\n".join(rows) or "No client sites yet."


def copy(root, to):
    if not to or ":" not in to:
        raise Stop("Set CLIENT_SITES_COPY to the second machine, like me@other:/path")
    subprocess.run(["rsync", "-a", "--delete", "--exclude=.lock", "--exclude=.watch.json*", root.rstrip("/") + "/", to.rstrip("/") + "/"], check=True, timeout=1800)
    return f"Copied {len(sites(root))} sites to the second machine."


def digest(stream):
    h = hashlib.sha256()
    for part in iter(lambda: stream.read(1 << 20), b""):
        h.update(part)
    return h.hexdigest()


def backup(root, where):
    if not where:
        raise Stop("Set CLIENT_SITES_BACKUP to a folder for the archives.")
    os.makedirs(where, mode=0o700, exist_ok=True)
    name = os.path.join(where, f"client-sites-{datetime.datetime.now():%Y%m%d-%H%M%S}.tar.gz")
    with tarfile.open(name + ".part", "w:gz") as tar:
        for entry in [*sites(root), "sites.json"]:
            if os.path.exists(os.path.join(root, entry)):
                tar.add(os.path.join(root, entry), arcname=entry)
    # Read it back and compare every file with the original.
    seen = 0
    with tarfile.open(name + ".part") as tar:
        for m in tar:
            if m.isfile():
                with open(os.path.join(root, m.name), "rb") as f:
                    if digest(tar.extractfile(m)) != digest(f):
                        raise Stop(f"The backup doesn't match the original: {m.name}")
                seen += 1
    want = sum(len(fs) for a in sites(root) for _, _, fs in os.walk(os.path.join(root, a)))
    if seen < want:
        raise Stop(f"The backup is missing files: {seen} of {want}.")
    os.replace(name + ".part", name)
    old = sorted(f for f in os.listdir(where) if re.fullmatch(r"client-sites-\d{8}-\d{6}\.tar\.gz", f))[:-KEEP_BACKUPS]
    for f in old:
        os.unlink(os.path.join(where, f))
    return f"Backed up {len(sites(root))} sites, {seen} files, and read every one back: {name}"


def main(args):
    env = settings()
    root = env.get("CLIENT_SITES_DIR", "")
    if not os.path.isabs(root):
        raise Stop("Set CLIENT_SITES_DIR to the folder the sites live in.")
    os.umask(0o022)
    os.makedirs(root, exist_ok=True)
    do = {"put": (2, lambda f, a: put(root, f, a)), "back": (1, lambda a: back(root, a)), "off": (1, lambda a: off(root, a)), "on": (1, lambda a: on(root, a)),
          "list": (0, lambda: show(root)), "copy": (0, lambda: copy(root, env.get("CLIENT_SITES_COPY"))), "backup": (0, lambda: backup(root, env.get("CLIENT_SITES_BACKUP")))}
    want, run = do.get(args[0] if args else "", (None, None))
    if run is None or len(args) - 1 != want:
        raise Stop(__doc__.strip())
    with open(os.path.join(root, ".lock"), "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        return run(*args[1:])


if __name__ == "__main__":
    try:
        print(main(sys.argv[1:]))
    except Stop as e:
        sys.exit(str(e))
