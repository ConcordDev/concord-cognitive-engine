#!/usr/bin/env python3
"""Checks that every client website is up, from the outside, and says so on Telegram when one isn't.

  watch.py /path/to/sites.json          run it every five minutes, from a different machine than the sites

A site is up when its own page comes back with its own title. Two misses in a row mean down.
Settings come from the environment:
  WATCH_BOT_TOKEN, WATCH_CHAT_ID   the Telegram bot and chat to tell. Without them it only prints.
  WATCH_STATE                      where it remembers what was down (default: beside sites.json)
Needs only Python 3.
"""
import html, json, os, re, sys, time, urllib.error, urllib.request
from concurrent.futures import ThreadPoolExecutor

WAIT = 15
VIA = os.environ.get("WATCH_VIA", "")  # for tests: ask this server for every site instead
CONTROL = os.environ.get("WATCH_CONTROL", "https://www.cloudflare.com/cdn-cgi/trace")
API = os.environ.get("WATCH_TELEGRAM", "https://api.telegram.org")


def get(url, headers=None):
    req = urllib.request.Request(url, headers={"User-Agent": "site-check", "Cache-Control": "no-cache", **(headers or {})})
    with urllib.request.urlopen(req, timeout=WAIT) as r:
        return r.status, r.read(400_000).decode("utf-8", "replace")


def problem(address, title):
    """What is wrong with a site, or None when it is up."""
    try:
        status, body = get(f"{VIA}/", {"Host": address}) if VIA else get(f"https://{address}/")
    except urllib.error.HTTPError as e:
        return f"error {e.code}"
    except Exception as e:
        reason = getattr(e, "reason", e)
        return "its security certificate isn't right" if "CERTIFICATE" in str(reason).upper() else "no answer"
    m = re.search(r"<title>(.*?)</title>", body, re.S | re.I)
    shown = " ".join(html.unescape(m[1]).split())[:200] if m else ""
    return None if status == 200 and shown == title else "a different page is showing"


def tell(text):
    print(text)
    token, chat = os.environ.get("WATCH_BOT_TOKEN"), os.environ.get("WATCH_CHAT_ID")
    if not token or not chat:
        return True
    try:
        req = urllib.request.Request(f"{API}/bot{token}/sendMessage", data=json.dumps({"chat_id": chat, "text": text}).encode(), headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=WAIT) as r:
            return r.status == 200
    except Exception as e:
        print(f"Telegram wasn't reached: {type(e).__name__}", file=sys.stderr)
        return False


def main(path):
    with open(path, encoding="utf-8") as f:
        sites = json.load(f)
    state_path = os.environ.get("WATCH_STATE") or os.path.join(os.path.dirname(os.path.abspath(path)), ".watch.json")
    try:
        with open(state_path, encoding="utf-8") as f:
            state = json.load(f)
    except (OSError, ValueError):
        state = {}
    now = int(time.time())
    with ThreadPoolExecutor(8) as pool:
        found = dict(zip(sites, pool.map(lambda a: problem(a, sites[a].get("title", "")), sites)))
    if sites and all(found.values()):
        try:
            get(CONTROL)
        except Exception:
            sys.exit("This machine's own internet is down, so nothing can be said about the sites.")
    down, back = [], []
    new = {}
    for a, wrong in found.items():
        was = state.get(a) or {}
        if wrong:
            new[a] = {"since": was.get("since", now), "misses": was.get("misses", 0) + 1, "told": was.get("told", False)}
            if new[a]["misses"] >= 2 and not new[a]["told"]:
                down.append((a, wrong))
        elif was.get("told"):
            back.append((a, max(1, (now - was["since"]) // 60)))
            new[a] = {**was, "back": True}
    lines = []
    if len(down) > 2 and len(down) == len(sites):
        lines.append(f"All {len(down)} client websites are down. That usually means the machine, its internet or the tunnel.")
    else:
        lines += [f"{a} is down: {wrong}." for a, wrong in down]
    lines += [f"{a} is back up. It was down about {m} minutes." for a, m in back]
    # Remember it as told only when it got through, so the next run tries again.
    if not lines or tell("\n".join(lines)):
        for a, _ in down:
            new[a]["told"] = True
        for a, _ in back:
            del new[a]
    else:
        for a, _ in back:
            new[a] = state[a]
    with open(state_path + ".new", "w", encoding="utf-8") as f:
        json.dump(new, f)
    os.replace(state_path + ".new", state_path)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__.strip())
    main(sys.argv[1])
