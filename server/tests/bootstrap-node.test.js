import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, mkdtempSync, writeFileSync, readFileSync as readTmp,
  mkdirSync, symlinkSync, chmodSync, existsSync, statSync, cpSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = new URL("../../ops/client-hosting/bootstrap-node.sh", import.meta.url).pathname;

test("bootstrap: bash -n clean, dry-run prints plan and changes nothing", () => {
  assert.equal(spawnSync("bash", ["-n", SCRIPT]).status, 0);
  const r = spawnSync("bash", [SCRIPT, "--dry-run"], { encoding: "utf8", timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /\[dry-run\] ufw default deny incoming/);
  assert.match(r.stdout, /PasswordAuthentication no/);
  assert.match(r.stdout, /PermitRootLogin no/);
  assert.match(r.stdout, /chmod 600/);
  assert.match(r.stdout, /apply=0/);
  assert.doesNotMatch(r.stdout, /^\+ /m); // no executed step lines
});

test("bootstrap: apply is root-gated and ssh is never world-open", () => {
  const src = readFileSync(SCRIPT, "utf8");
  assert.match(src, /--apply must run as root/);
  assert.doesNotMatch(src, /ufw allow (22|ssh)\b/);
  assert.doesNotMatch(src, /allow[^\n]*0\.0\.0\.0\/0/, "world is never an allow source");
  const r = spawnSync("bash", [SCRIPT, "--bogus"], { encoding: "utf8" });
  assert.equal(r.status, 2);
});


const runBoot = (args, env = {}) => spawnSync("bash", [SCRIPT, ...args],
  { encoding: "utf8", timeout: 30000, env: { ...process.env, ...env } });

test("bootstrap: --ssh-from validated (garbage/world-open/missing refuse, CIDRs pass)", () => {
  for (const bad of [["--ssh-from", "garbage"], ["--ssh-from", "999.1.1.1/24"],
      ["--ssh-from", "0.0.0.0/0"], ["--ssh-from", "::/0"], ["--ssh-from"]]) {
    assert.equal(runBoot(["--dry-run", ...bad]).status, 2, bad.join(" "));
  }
  assert.equal(runBoot(["--dry-run", "--ssh-from", "203.0.113.0/24"]).status, 0);
  assert.equal(runBoot(["--dry-run", "--ssh-from", "2001:db8::/32"]).status, 0);
});

test("bootstrap: per-client networks + caps implemented from the registry", () => {
  const clients = new URL("../../ops/client-hosting/clients.example.json", import.meta.url).pathname;
  const r = runBoot(["--dry-run", "--clients", clients]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /docker network create --internal client-example-shop/);
  assert.match(r.stdout, /docker update --memory=1024m --cpus=1 .*example-shop/);
  assert.equal(runBoot(["--dry-run", "--clients", "/nonexistent/clients.json"]).status, 2);
  const dir = mkdtempSync(join(tmpdir(), "boot-"));
  const bad = join(dir, "clients.json");
  writeFileSync(bad, JSON.stringify({ clients: [{ id: "Bad Id!", container: "x" }] }));
  assert.equal(runBoot(["--dry-run", "--clients", bad]).status, 2);
});

test("bootstrap: SSH allow lands before UFW enable; session-cut is refused on apply", () => {
  const r = runBoot(["--dry-run", "--ssh-from", "203.0.113.0/24"],
    { SSH_CONNECTION: "198.51.100.9 50000 192.0.2.1 22" });
  assert.equal(r.status, 0, r.stderr);
  const allowAt = r.stdout.indexOf("ufw allow from 203.0.113.0/24");
  const enableAt = r.stdout.indexOf("ufw --force enable");
  assert.ok(allowAt >= 0 && enableAt > allowAt, "allow rule precedes enable");
  assert.match(r.stdout, /SSH session .* would be cut/, "dry-run warns about the live session");
  const src = readFileSync(SCRIPT, "utf8");
  assert.match(src, /SSH_CONNECTION/, "apply checks the live SSH session");
  // A session inside the allowed CIDR gets no warning.
  const ok = runBoot(["--dry-run", "--ssh-from", "203.0.113.0/24"],
    { SSH_CONNECTION: "203.0.113.9 50000 192.0.2.1 22" });
  assert.doesNotMatch(ok.stdout, /would be cut/);
});

test("bootstrap: backup hook parent dir created, operator edits never overwritten", () => {
  const dir = mkdtempSync(join(tmpdir(), "boot-hook-"));
  const hook = join(dir, "nested", "backup-hook.sh");
  const fresh = runBoot(["--dry-run"], { BACKUP_HOOK: hook });
  assert.equal(fresh.status, 0, fresh.stderr);
  assert.match(fresh.stdout, new RegExp(`mkdir -p ${join(dir, "nested")}`));
  writeFileSync(join(dir, "keep.sh"), "# operator edits\n");
  const keep = runBoot(["--dry-run"], { BACKUP_HOOK: join(dir, "keep.sh") });
  assert.match(keep.stdout, /exists.*not overwriting/i);
  assert.equal(readTmp(join(dir, "keep.sh"), "utf8"), "# operator edits\n");
});

test("bootstrap: registry validation is strict and pre-mutation (parity with JS)", () => {
  const dir = mkdtempSync(join(tmpdir(), "boot-strict-"));
  const file = join(dir, "clients.json");
  const badRegistries = [
    [{ id: "a-shop", container: "same" }, { id: "b-shop", container: "same" }],
    [{ id: "a-shop", container: "aa", enabled: "false" }],
    [{ id: "a-shop", container: "aa", cpus: true }],
    [{ id: "a-shop", container: "aa", memoryMb: "1024" }],
    [{ id: "a-shop", container: "aa", memoryMb: 1024.5 }],
    // bool is an int subclass in Python (True == 1): never a port
    // or a memory size, exactly as JS Number.isInteger(true) refuses.
    [{ id: "a-shop", container: "aa", memoryMb: true }],
    [{ id: "a-shop", container: "aa", port: true }],
    [{ id: "a-shop", container: "aa", port: 18080.5 }],
    [{ id: "a-shop", container: "aa", port: "18080" }],
    [{ id: "a-shop", container: "aa", port: 18080 },
     { id: "b-shop", container: "bb", port: 18080 }],
    [{ id: "a-shop", container: "aa", healthPath: "health" }],
    // Trailing newline: Python re $ matches before a final \n, JS $
    // does not — fullmatch parity, or bootstrap accepts what the
    // watchdog/server validators refuse (and vice versa).
    [{ id: "a-shop\n", container: "aa" }],
    [{ id: "a-shop", container: "aa\n" }],
    [{ id: "a-shop", container: "aa", healthPath: "/health\n" }],
    // JS \s includes U+FEFF (BOM); Python \s does not — "/\uFEFF"
    // must refuse here exactly as the JS validators refuse it.
    [{ id: "a-shop", container: "aa", healthPath: "/\uFEFF" }],
    // JS length is UTF-16 code units: "/" + 100 astral chars is
    // 201 units (over the 200 cap) but only 101 Python code points.
    [{ id: "a-shop", container: "aa", healthPath: `/${"\u{1F600}".repeat(100)}` }],
    [{ id: "a-shop", container: "aa", bogus: 1 }],
    [{ id: "a-shop", container: "aa", enabled: false, cpus: "x" }],
    ["nope"],
  ];
  for (const clients of badRegistries) {
    writeFileSync(file, JSON.stringify({ clients }));
    const r = runBoot(["--dry-run", "--clients", file]);
    assert.equal(r.status, 2, JSON.stringify(clients));
    assert.doesNotMatch(r.stdout, /\[dry-run\] ufw/,
      "validation refuses before any planned mutation");
  }
  writeFileSync(file, JSON.stringify({ clients: [], bogus: 1 }));
  assert.equal(runBoot(["--dry-run", "--clients", file]).status, 2,
    "unknown top-level key");
  // A disabled client sharing a port is fine and emits no network row.
  writeFileSync(file, JSON.stringify({ clients: [
    { id: "a-shop", container: "aa", port: 18080, enabled: false },
    { id: "b-shop", container: "bb", port: 18080 }] }));
  const okRun = runBoot(["--dry-run", "--clients", file]);
  assert.equal(okRun.status, 0, okRun.stderr);
  assert.doesNotMatch(okRun.stdout, /client-a-shop/);
  assert.match(okRun.stdout, /client-b-shop/);
  // The converse parity direction: U+001C/U+0085 are Python-only
  // whitespace (JS \S accepts them) and astral chars at the UTF-16
  // boundary (199/200 units) are valid — bootstrap must not refuse
  // what the JS validators accept.
  for (const healthPath of ["/\u001C", "/\u0085",
      `/${"\u{1F600}".repeat(99)}`, `/${"\u{1F600}".repeat(99)}a`]) {
    writeFileSync(file, JSON.stringify({ clients: [
      { id: "a-shop", container: "aa", healthPath }] }));
    const r = runBoot(["--dry-run", "--clients", file]);
    assert.equal(r.status, 0,
      `JS-valid healthPath ${JSON.stringify(healthPath)}: ${r.stderr}`);
  }
  // Integral floats: JSON 18080.0 / 1.808e4 parse to the integer
  // 18080 in JS (Number.isInteger accepts, watchdog runs), but to a
  // Python float — bootstrap must accept them too, and emit the
  // memory cap as an integer (docker --memory=1024m, not 1024.0m).
  // Raw JSON text: JSON.stringify would collapse 18080.0 to 18080.
  for (const raw of [
      '{"clients":[{"id":"a-shop","container":"aa","port":18080.0,' +
        '"memoryMb":1024.0}]}',
      '{"clients":[{"id":"a-shop","container":"aa","port":1.808e4,' +
        '"memoryMb":1.024e3}]}']) {
    writeFileSync(file, raw);
    const r = runBoot(["--dry-run", "--clients", file]);
    assert.equal(r.status, 0, `integral-float registry ${raw}: ${r.stderr}`);
    assert.match(r.stdout, /docker update --memory=1024m /);
    assert.doesNotMatch(r.stdout, /1024\.0m/);
  }
  // An integral-float port duplicates the same integer port.
  writeFileSync(file,
    '{"clients":[{"id":"a-shop","container":"aa","port":18080.0},' +
    '{"id":"b-shop","container":"bb","port":18080}]}');
  assert.equal(runBoot(["--dry-run", "--clients", file]).status, 2,
    "18080.0 and 18080 are the same enabled port");
});

// ---- Fake-node apply harness: stateful ufw/docker/sshd + logging stubs,
// so --apply paths run end to end without touching the host. ----
const FAKE_BIN = `#!/usr/bin/env python3
# Fake node binaries for bootstrap apply tests: stateful ufw/docker/sshd
# plus logging stubs. Dispatches on argv[0] basename; state in $FAKE_STATE,
# every call appended to $FAKE_LOG.
import json, os, shutil, sys

name = os.path.basename(sys.argv[0])
args = sys.argv[1:]
state = os.environ["FAKE_STATE"]
os.makedirs(state, exist_ok=True)
with open(os.environ["FAKE_LOG"], "a") as fh:
    fh.write(name + " " + " ".join(args) + "\\n")

def marker(n, create=False):
    p = os.path.join(state, n)
    if create:
        open(p, "a").close()
    return os.path.exists(p)

if name == "id":
    if args == ["-u"]:
        print("0")
    elif args[:1] == ["-nG"]:
        print("concord-ops docker" if marker("usermod-done") else "concord-ops")
    else:
        print(f"uid=999({args[0]}) gid=999({args[0]}) groups=999({args[0]})")
elif name == "getent":
    if args == ["group", "docker"] and marker("docker-group"):
        print("docker:x:998:")
    else:
        sys.exit(2)
elif name == "groupadd":
    marker("docker-group", create=True)
elif name == "usermod":
    marker("usermod-done", create=True)
elif name == "useradd":
    pass
elif name == "runuser":
    rest = args[args.index("--") + 1:]
    os.execvp(rest[0], rest)
elif name in ("systemctl", "apt-get", "ip"):
    if args[:1] == ["is-enabled"]:
        print("enabled")
    if args[:1] == ["is-active"]:
        print("active")
elif name == "install":
    mode, owner, directory, paths = None, None, False, []
    i = 0
    while i < len(args):
        a = args[i]
        if a == "-d":
            directory = True
        elif a == "-m":
            i += 1; mode = args[i]
        elif a == "-o":
            i += 1; owner = args[i]
        elif a.startswith("-m"):
            mode = a[2:]
        else:
            paths.append(a)
        i += 1
    if directory:
        for p in paths:
            os.makedirs(p, exist_ok=True)
            if mode:
                os.chmod(p, int(mode, 8))
    else:
        src, dst = paths
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        if src == "/dev/stdin":
            with open(dst, "wb") as out:
                out.write(sys.stdin.buffer.read())
        else:
            shutil.copyfile(src, dst)
        if mode:
            os.chmod(dst, int(mode, 8))
elif name == "sshd":
    if "-T" in args:
        fixture = os.path.join(state, "sshd-T.txt")
        if os.path.exists(fixture):
            print(open(fixture).read(), end="")
        else:
            print("passwordauthentication no\\nkbdinteractiveauthentication no\\n"
                  "permitrootlogin no\\npubkeyauthentication yes")
elif name == "ufw":
    rules_path = os.path.join(state, "ufw-rules.txt")
    rules = [l.rstrip("\\n") for l in open(rules_path)] if os.path.exists(rules_path) else []
    def save():
        with open(rules_path, "w") as fh:
            fh.write("".join(r + "\\n" for r in rules))
    defaults_path = os.path.join(state, "ufw-defaults.json")
    defaults = json.load(open(defaults_path)) if os.path.exists(defaults_path) \
        else {"incoming": "deny", "outgoing": "allow", "routed": "disabled"}
    if args[:1] == ["status"]:
        numbered = "numbered" in args
        print("Status: active")
        if not numbered:
            print(f"Default: {defaults['incoming']} (incoming), "
                  f"{defaults['outgoing']} (outgoing), {defaults['routed']} (routed)")
        print("\\n     To                         Action      From")
        print("     --                         ------      ----")
        for idx, rule in enumerate(rules, 1):
            parts = rule.split("|")
            to, action, frm = parts[:3]
            comment = parts[3] if len(parts) > 3 else ""
            prefix = f"[ {idx}] " if numbered else ""
            # Real ufw renders a rule comment as a trailing
            # "  # <comment>" suffix after the From column.
            suffix = f"  # {comment}" if comment else ""
            print(f"{prefix}{to:<28} {action:<12} {frm}{suffix}")
    elif args[:1] == ["allow"]:
        # allow from CIDR to any port 22 proto tcp comment '...'
        # allow in on tailscale0 to any port 22 proto tcp comment '...'
        comment = args[args.index("comment") + 1] if "comment" in args else ""
        suffix = f"|{comment}" if comment else ""
        if args[1] == "from":
            rules.append(f"22/tcp|ALLOW IN|{args[2]}{suffix}")
        else:
            rules.append(f"22/tcp on tailscale0|ALLOW IN|Anywhere{suffix}")
        save()
    elif "delete" in args:
        n = int(args[-1])
        del rules[n - 1]
        save()
    elif args[:1] == ["default"] and len(args) == 3:
        # default deny routed is ignored when the stuck marker exists
        # (simulates a node where the policy does not take).
        if not (args[2] == "routed" and marker("ufw-routed-stuck")):
            defaults[args[2]] = args[1]
            json.dump(defaults, open(defaults_path, "w"))
    # enable: log only
elif name == "docker":
    nets_path = os.path.join(state, "docker-networks.json")
    nets = json.load(open(nets_path)) if os.path.exists(nets_path) else {}
    containers_path = os.path.join(state, "docker-containers.txt")
    containers = [l.strip() for l in open(containers_path)] if os.path.exists(containers_path) else []
    def save_nets():
        json.dump(nets, open(nets_path, "w"))
    if args[:2] == ["network", "inspect"]:
        fmt = args[args.index("-f") + 1] if "-f" in args else ""
        net = nets.get(args[-1])
        if net is None:
            sys.exit(1)
        if "Internal" in fmt:
            print("true" if net["internal"] else "false")
        elif "Containers" in fmt:
            print(net["containers"])
        else:
            print(json.dumps([net]))
    elif args[:2] == ["network", "create"]:
        nets[args[-1]] = {"internal": "--internal" in args, "containers": 0}
        save_nets()
        print("net-id")
    elif args[:2] in (["network", "rm"], ["network", "remove"]):
        nets.pop(args[-1], None)
        save_nets()
        print(args[-1])
    elif args[:1] == ["inspect"]:
        if args[-1] not in containers:
            sys.exit(1)
        print("true")
    elif args[:1] in (["version"], ["info"]):
        print("27.0.0")
    # update/restart: log only
else:
    sys.exit(0)
`;
function fakeNode({ ufwRules = [], networks = {}, containers = [],
    sshdT = null, units = "good", ufwRoutedStuck = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "boot-node-"));
  const bin = join(dir, "bin"); const state = join(dir, "state");
  mkdirSync(bin); mkdirSync(state);
  writeFileSync(join(bin, "fakebin.py"), FAKE_BIN);
  for (const n of ["id", "getent", "groupadd", "usermod", "useradd",
      "runuser", "systemctl", "apt-get", "ip", "install", "sshd", "ufw", "chown",
      "docker"]) {
    symlinkSync(join(bin, "fakebin.py"), join(bin, n));
  }
  chmodSync(join(bin, "fakebin.py"), 0o755);
  writeFileSync(join(state, "ufw-rules.txt"),
    ufwRules.map((r) => r.join("|")).join("\n") + (ufwRules.length ? "\n" : ""));
  writeFileSync(join(state, "docker-networks.json"), JSON.stringify(networks));
  writeFileSync(join(state, "docker-containers.txt"), containers.join("\n"));
  if (sshdT) writeFileSync(join(state, "sshd-T.txt"), sshdT);
  if (ufwRoutedStuck) writeFileSync(join(state, "ufw-routed-stuck"), "");
  const unitDir = join(dir, "units"); mkdirSync(unitDir);
  if (units !== "absent") {
    // Deployed layout: watchdog + vendored validator copied beside the
    // registry, exactly what the units' ExecStart points at.
    const hosting = join(dir, "hosting"); mkdirSync(hosting, { recursive: true });
    const opsDir = new URL("../../ops/client-hosting/", import.meta.url).pathname;
    cpSync(join(opsDir, "watchdog.mjs"), join(hosting, "watchdog.mjs"));
    cpSync(join(opsDir, "client-registry.mjs"), join(hosting, "client-registry.mjs"));
    let script = join(hosting, "watchdog.mjs");
    if (units === "bad-exec") script = join(dir, "nope", "watchdog.mjs");
    if (units === "missing-validator") {
      const bare = join(dir, "bare"); mkdirSync(bare);
      copyFileSync(join(opsDir, "watchdog.mjs"), join(bare, "watchdog.mjs"));
      script = join(bare, "watchdog.mjs"); // sibling validator NOT copied
    }
    for (const u of ["client-watchdog.service", "uptime-check.service"]) {
      writeFileSync(join(unitDir, u),
        "[Service]\nUser=concord-ops\n" +
        (units === "old" ? "" : "SupplementaryGroups=docker\n") +
        `WorkingDirectory=${hosting}\n` +
        `ExecStart=${process.execPath} ${script} --registry ${join(dir, "clients.json")} ` +
        `--status-file ${join(hosting, "state", "status.json")}\n`);
    }
  }
  const clientsFile = join(dir, "clients.json");
  writeFileSync(clientsFile, JSON.stringify({ clients: [
    { id: "example-shop", container: "example-shop", port: 18080,
      enabled: true, memoryMb: 1024, cpus: 1, healthPath: "/health" }] }));
  const log = join(dir, "calls.log");
  const env = { PATH: `${bin}:${process.env.PATH}`, FAKE_STATE: state,
    FAKE_LOG: log, SSH_CONNECTION: "",
    STATE_DIR: join(dir, "hosting", "state"),
    SECRETS_DIR: join(dir, "hosting", "secrets"),
    BACKUP_HOOK: join(dir, "hosting", "backup-hook.sh"),
    SSHD_DROPIN: join(dir, "sshd_config.d", "10-client-hosting.conf"),
    AUTO_UPGRADES_FILE: join(dir, "apt", "20auto-upgrades"),
    SYSTEMD_UNIT_DIR: unitDir };
  return { dir, state, log, env, clientsFile,
    calls: () => existsSync(log) ? readTmp(log, "utf8") : "",
    ufwRules: () => readTmp(join(state, "ufw-rules.txt"), "utf8"),
    networks: () => JSON.parse(readTmp(join(state, "docker-networks.json"), "utf8")) };
}
const applyBoot = (node, extra = []) => runBoot(
  ["--apply", "--ssh-from", "203.0.113.0/24", "--clients", node.clientsFile,
   ...extra], node.env);

test("bootstrap apply: state dir, docker access, broad UFW remediated, network verified internal, self-check passes", () => {
  const node = fakeNode({
    ufwRules: [["22/tcp", "ALLOW IN", "Anywhere"],
               ["443/tcp", "ALLOW IN", "Anywhere"],
               ["22/tcp (v6)", "ALLOW IN", "Anywhere (v6)"],
               ["22/tcp on tailscale0", "ALLOW IN", "Anywhere"],
               ["8443/tcp", "ALLOW IN", "198.51.100.0/24"],
               ["80/tcp", "ALLOW FWD", "Anywhere"],
               ["443/tcp (v6)", "ALLOW FWD", "Anywhere (v6)"],
               ["8443/tcp", "ALLOW FWD", "198.51.100.0/24"],
               // Interface form (ufw route rules): the ingress
               // interface rides in the From column, egress in To.
               ["Anywhere on eth1", "ALLOW FWD", "Anywhere on eth0"],
               ["Anywhere (v6) on eth1", "ALLOW FWD", "Anywhere (v6) on eth0"],
               ["Anywhere on eth1", "ALLOW FWD", "0.0.0.0/0 on eth0"],
               ["Anywhere (v6) on eth1", "ALLOW FWD", "::/0 on eth0"],
               ["Anywhere on eth1", "ALLOW FWD", "10.0.0.0/8 on eth0"],
               // eth0 -> tailscale0: public ingress forwarded onto
               // the tailnet. The To-side tailscale0 must NOT exempt
               // it; only tailnet ingress (From side) is exempt.
               ["Anywhere on tailscale0", "ALLOW FWD", "Anywhere on eth0"],
               // tailscale0 -> eth0 and a specific CIDR on an
               // interface are the operator's intended rules: kept.
               ["Anywhere on eth0", "ALLOW FWD", "Anywhere on tailscale0"],
               ["Anywhere on eth1", "ALLOW FWD", "198.51.100.0/24 on eth0"],
               ["22/tcp", "ALLOW IN", "203.0.113.0/24 on eth0"],
               // Comment suffixes (real ufw renders "  # <comment>"
               // after From): a commented broad rule is still broad,
               // and comment text must not spoof an exemption.
               ["2222/tcp", "ALLOW IN", "Anywhere", "world ssh"],
               ["2222/tcp (v6)", "ALLOW IN", "Anywhere (v6)", "world v6"],
               ["2222/tcp", "ALLOW IN", "10.0.0.0/8", "wide net"],
               ["8080/tcp", "ALLOW FWD", "Anywhere", "route out"],
               ["Anywhere on eth1", "ALLOW FWD", "Anywhere on eth0", "route"],
               ["2223/tcp", "ALLOW IN", "Anywhere", "on tailscale0"],
               ["Anywhere on eth1", "ALLOW FWD", "Anywhere on eth0",
                "on tailscale0"],
               ["2224/tcp", "ALLOW IN", "Anywhere", "203.0.113.0/24"],
               // A DENY rule whose comment mentions an allow is not
               // an allow: the comment is stripped before parsing.
               ["2225/tcp", "DENY IN", "Anywhere", "note  ALLOW IN  Anywhere"],
               // Commented intended rules stay: tailnet-bound IN,
               // tailnet-ingress FWD, exact --ssh-from, specific CIDR.
               ["2226/tcp on tailscale0", "ALLOW IN", "Anywhere",
                "ssh via tailnet only"],
               ["Anywhere on eth2", "ALLOW FWD", "Anywhere on tailscale0",
                "tailnet route"],
               ["2227/tcp", "ALLOW IN", "203.0.113.0/24", "ssh restricted"],
               ["8443/tcp", "ALLOW FWD", "198.51.100.0/24", "partner"],
               ["9000/tcp", "ALLOW OUT", "Anywhere"]],
    networks: { "client-example-shop": { internal: false, containers: 0 } },
    containers: ["example-shop"] });
  const r = applyBoot(node);
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  // State dir provisioned owner-only for the ops user.
  assert.equal(statSync(node.env.STATE_DIR).mode & 0o777, 0o700);
  assert.match(node.calls(), /install -d -m 0700 -o concord-ops .*state/);
  // Docker access: group provisioned + ops user added (units carry
  // SupplementaryGroups=docker, pinned separately below).
  assert.match(node.calls(), /groupadd --system docker/);
  assert.match(node.calls(), /usermod -aG docker concord-ops/);
  // Broad allows deleted (descending), restricted + tailnet + specific
  // CIDR rules kept.
  const rules = node.ufwRules();
  assert.doesNotMatch(rules, /22\/tcp\|ALLOW IN\|Anywhere\n/);
  assert.doesNotMatch(rules, /^443\/tcp/m);
  assert.doesNotMatch(rules, /\(v6\)/);
  assert.match(rules, /tailscale0/);
  assert.match(rules, /198\.51\.100\.0\/24/);
  assert.match(rules, /203\.0\.113\.0\/24/, "restricted ssh rule present");
  // Broad FORWARDED allows are deleted too (routed traffic bypasses
  // the inbound audit otherwise); specific-CIDR FWD and OUT rules stay.
  assert.doesNotMatch(rules, /^80\/tcp\|ALLOW FWD/m);
  assert.doesNotMatch(rules, /443\/tcp \(v6\)\|ALLOW FWD/);
  assert.match(rules, /8443\/tcp\|ALLOW FWD\|198\.51\.100\.0\/24/);
  // Interface-form broad FWD (v4/v6/world-CIDR/wide-CIDR on eth0) is
  // deleted: " on <iface>" and " (v6)" are stripped before the broad
  // check, or "Anywhere on eth0" reads as a specific source.
  assert.doesNotMatch(rules, /ALLOW FWD\|Anywhere on eth0/);
  assert.doesNotMatch(rules, /ALLOW FWD\|Anywhere \(v6\) on eth0/);
  assert.doesNotMatch(rules, /ALLOW FWD\|0\.0\.0\.0\/0 on eth0/);
  assert.doesNotMatch(rules, /ALLOW FWD\|::\/0 on eth0/);
  assert.doesNotMatch(rules, /ALLOW FWD\|10\.0\.0\.0\/8 on eth0/);
  // eth0 -> tailscale0 deleted (egress tailscale0 is not an
  // exemption); tailscale0 -> eth0 kept (tailnet ingress, From side).
  assert.doesNotMatch(rules, /^Anywhere on tailscale0\|ALLOW FWD/m);
  assert.match(rules, /^Anywhere on eth0\|ALLOW FWD\|Anywhere on tailscale0$/m);
  assert.match(rules, /ALLOW FWD\|198\.51\.100\.0\/24 on eth0/,
    "specific CIDR on an interface is kept");
  assert.match(rules, /22\/tcp\|ALLOW IN\|203\.0\.113\.0\/24 on eth0/,
    "operator --ssh-from on an interface is kept");
  // Commented broad rules are deleted: the "  # <comment>" suffix is
  // stripped before the audit, or "Anywhere  # world ssh" reads as a
  // specific source and survives. Comment text spoofing tailscale0
  // or the --ssh-from CIDR earns no exemption.
  assert.doesNotMatch(rules, /^2222\/tcp\|ALLOW IN\|Anywhere\|/m);
  assert.doesNotMatch(rules, /^2222\/tcp \(v6\)\|/m);
  assert.doesNotMatch(rules, /\|10\.0\.0\.0\/8\|/);
  assert.doesNotMatch(rules, /^8080\/tcp\|ALLOW FWD\|Anywhere\|/m);
  assert.doesNotMatch(rules, /^2223\/tcp\|/m,
    "comment 'on tailscale0' does not exempt a broad IN rule");
  assert.doesNotMatch(rules, /^2224\/tcp\|/m,
    "comment naming the --ssh-from CIDR does not exempt a broad rule");
  // The commented interface-form FWD rules (plain + tailscale-spoof
  // comment) are gone too — no FWD-from-eth0 broad line of any kind.
  assert.doesNotMatch(rules, /ALLOW FWD\|Anywhere on eth0(\||$)/m);
  // A DENY rule is never deleted for words in its comment.
  assert.match(rules, /^2225\/tcp\|DENY IN\|Anywhere\|/m);
  // Commented intended rules are kept, incl. the restricted rule
  // bootstrap itself adds with a comment (harness renders it).
  assert.match(rules, /^2226\/tcp on tailscale0\|ALLOW IN\|Anywhere\|ssh via tailnet only$/m,
    "commented tailnet-bound IN kept");
  assert.match(rules, /^Anywhere on eth2\|ALLOW FWD\|Anywhere on tailscale0\|tailnet route$/m,
    "commented tailnet-ingress FWD kept");
  assert.match(rules, /^2227\/tcp\|ALLOW IN\|203\.0\.113\.0\/24\|ssh restricted$/m,
    "commented exact --ssh-from kept");
  assert.match(rules, /^8443\/tcp\|ALLOW FWD\|198\.51\.100\.0\/24\|partner$/m,
    "commented specific-CIDR FWD kept");
  assert.match(rules, /^22\/tcp\|ALLOW IN\|203\.0\.113\.0\/24\|ssh restricted$/m,
    "bootstrap's own commented restricted rule survives its audit");
  assert.match(rules, /9000\/tcp\|ALLOW OUT\|Anywhere/);
  // Routed default is denied and verified, not left disabled/allow.
  assert.match(node.calls(), /ufw default deny routed/);
  assert.match(r.stdout, /self-check PASS: ufw .*deny routed/);
  // Pre-existing non-internal network with nothing attached: recreated.
  assert.equal(node.networks()["client-example-shop"].internal, true);
  assert.match(node.calls(), /docker network rm client-example-shop/);
  assert.match(node.calls(), /docker network create --internal client-example-shop/);
  // Post-apply self-check ran and passed, incl. effective sshd -T.
  assert.match(node.calls(), /sshd -T/);
  assert.match(r.stdout, /self-check.*PASS.*sshd/i);
  assert.match(r.stdout, /self-check.*PASS.*ufw/i);
  assert.match(r.stdout, /self-check.*PASS.*network/i);
  assert.match(r.stdout, /self-check PASS: unit client-watchdog\.service ExecStart loads/);
  assert.doesNotMatch(r.stdout + r.stderr, /self-check FAIL/);
});

test("bootstrap apply: self-check fails loudly on sshd -T mismatch, attached non-internal network, unit without docker group", () => {
  const badSshd = fakeNode({ containers: ["example-shop"], sshdT:
    "passwordauthentication yes\nkbdinteractiveauthentication no\n" +
    "permitrootlogin prohibit-password\npubkeyauthentication yes\n" });
  const r1 = applyBoot(badSshd);
  assert.notEqual(r1.status, 0, "effective sshd config must be verified, not assumed");
  assert.match(r1.stdout + r1.stderr, /self-check FAIL.*sshd/i);

  const attached = fakeNode({ containers: ["example-shop"],
    networks: { "client-example-shop": { internal: false, containers: 1 } } });
  const r2 = applyBoot(attached);
  assert.notEqual(r2.status, 0, "non-internal network with containers must not pass");
  assert.match(r2.stdout + r2.stderr, /self-check FAIL.*network/i);
  assert.doesNotMatch(attached.calls(), /network rm/,
    "attached network is never yanked from a running client");
  assert.equal(attached.networks()["client-example-shop"].internal, false);

  const oldUnit = fakeNode({ containers: ["example-shop"], units: "old" });
  const r3 = applyBoot(oldUnit);
  assert.notEqual(r3.status, 0, "installed unit without SupplementaryGroups=docker fails");
  assert.match(r3.stdout + r3.stderr, /self-check FAIL.*unit/i);
});

test("bootstrap apply: self-check fails when default deny routed does not take", () => {
  const node = fakeNode({ containers: ["example-shop"], ufwRoutedStuck: true });
  const r = applyBoot(node);
  assert.notEqual(r.status, 0, "routed policy must be verified effective, not assumed");
  assert.match(r.stdout + r.stderr, /self-check FAIL: ufw .*routed/i);
});

test("bootstrap apply: invalid registry refuses before any mutation call", () => {
  const node = fakeNode({});
  writeFileSync(node.clientsFile, JSON.stringify({ clients: [
    { id: "a-shop", container: "same" }, { id: "b-shop", container: "same" }] }));
  const r = applyBoot(node);
  assert.equal(r.status, 2);
  assert.equal(node.calls(), "", "no fake binary was invoked: validation is pre-mutation");
});

test("bootstrap dry-run: plans state dir, docker group, broad-rule deletions, self-check; deletes nothing", () => {
  const node = fakeNode({
    ufwRules: [["22/tcp", "ALLOW IN", "Anywhere"],
               ["80/tcp", "ALLOW FWD", "Anywhere"],
               ["2222/tcp", "ALLOW IN", "Anywhere", "world ssh"]],
    containers: ["example-shop"] });
  const r = runBoot(["--dry-run", "--ssh-from", "203.0.113.0/24",
    "--clients", node.clientsFile], node.env);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /install -d -m 0700 -o concord-ops .*state/);
  assert.match(r.stdout, /usermod -aG docker concord-ops/);
  assert.match(r.stdout, /would delete broad UFW rule.*22\/tcp.*Anywhere/i);
  assert.match(r.stdout, /would delete broad UFW rule.*80\/tcp.*FWD.*Anywhere/i);
  assert.match(r.stdout, /would delete broad UFW rule.*2222\/tcp.*Anywhere/i,
    "commented broad rule is planned for deletion in dry-run too");
  assert.match(r.stdout, /\[dry-run\] ufw default deny routed/);
  assert.match(r.stdout, /self-check/i);
  assert.doesNotMatch(node.calls(), /ufw .*delete/);
  assert.equal(existsSync(node.env.STATE_DIR), false, "dry-run creates nothing");
});

test("bootstrap apply: self-check fails when a unit ExecStart cannot load from the deployed layout", () => {
  const missing = fakeNode({ containers: ["example-shop"], units: "bad-exec" });
  const r1 = applyBoot(missing);
  assert.notEqual(r1.status, 0, "ExecStart pointing at a missing script must fail");
  assert.match(r1.stdout + r1.stderr, /self-check FAIL: unit .* ExecStart script missing/);

  const noValidator = fakeNode({ containers: ["example-shop"], units: "missing-validator" });
  const r2 = applyBoot(noValidator);
  assert.notEqual(r2.status, 0, "watchdog without its vendored validator must fail");
  assert.match(r2.stdout + r2.stderr, /self-check FAIL: unit .* ExecStart does not load/);
});

test("systemd units: watchdog + uptime run as ops with docker supplementary group and state write path", () => {
  for (const u of ["client-watchdog.service", "uptime-check.service"]) {
    const src = readFileSync(new URL(
      `../../ops/client-hosting/systemd/${u}`, import.meta.url), "utf8");
    assert.match(src, /^User=concord-ops$/m, u);
    assert.match(src, /^SupplementaryGroups=docker$/m, u);
    assert.match(src, /^ReadWritePaths=\/opt\/client-hosting\/state$/m, u);
    assert.match(src, /^WorkingDirectory=\/opt\/client-hosting$/m, u);
    assert.match(src, new RegExp(
      "^ExecStart=/usr/bin/node /opt/client-hosting/watchdog\\.mjs " +
      "--registry /opt/client-hosting/clients\\.json .*--status-file " +
      "/opt/client-hosting/state/status\\.json$", "m"), u);
  }
});
