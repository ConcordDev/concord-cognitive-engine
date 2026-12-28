// Test-only preload for tests/airgap-boot.test.js.
//
// Records every attempted outbound connection to a non-local host — at the
// fetch layer, the TCP layer (net.Socket.connect, which also covers
// http/https requests and native SDKs), DNS (lookup AND the resolve*
// family, callback + promises + Resolver instances), UDP sends, and
// child-process spawns that look like network tools — appending one JSON
// line per attempt to $AIRGAP_ATTEMPT_LOG. It never blocks: the point is
// that under CONCORD_AIRGAP=1 the server's own guard/jobs/refusals must
// keep the log empty.
//
// The host oracle below is deliberately INDEPENDENT of lib/airgap.js
// (audit D9): it re-derives "local" from first principles (loopback,
// RFC1918, ULA/link-local v6, single-label service names, *.local /
// *.internal, this machine's own interface addresses; metadata endpoints
// always external; CGNAT/link-local v4 counted as attempts) so a bug in
// the production classifier cannot blind the test that checks it.
import fs from "node:fs";
import net from "node:net";
import dns from "node:dns";
import dgram from "node:dgram";
import childProcess from "node:child_process";
import { networkInterfaces } from "node:os";

const logPath = process.env.AIRGAP_ATTEMPT_LOG;
if (logPath) {
  const ownHosts = new Set(["127.0.0.1", "localhost", "0.0.0.0", "::1"]);
  for (const entries of Object.values(networkInterfaces())) {
    for (const info of entries || []) {
      if (info && info.address) ownHosts.add(info.address.toLowerCase());
    }
  }
  const METADATA = new Set([
    "169.254.169.254", "169.254.170.2", "100.100.100.200", "fd00:ec2::254",
    "metadata.google.internal", "metadata.google", "metadata.goog", "metadata",
  ]);
  // Canonical IPv6 groups, re-derived here (audit R1): every spelling
  // of an address must classify the same, metadata included.
  function ipv6Groups(host) {
    let h = host;
    if (!h.includes(":")) return null;
    const v4 = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
    let tail = [];
    if (v4) {
      const o = v4.slice(1).map(Number);
      if (o.some((x) => x > 255)) return null;
      tail = [(o[0] << 8) | o[1], (o[2] << 8) | o[3]];
      h = h.slice(0, v4.index).replace(/:$/, "");
      if (!h) return null;
    }
    const halves = h.split("::");
    if (halves.length > 2) return null;
    const side = (x) => {
      if (x === "") return [];
      const out = [];
      for (const part of x.split(":")) {
        if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
        out.push(parseInt(part, 16));
      }
      return out;
    };
    const head = side(halves[0]);
    if (head === null) return null;
    if (halves.length === 1) {
      const g = [...head, ...tail];
      return g.length === 8 ? g : null;
    }
    const rest = side(halves[1]);
    if (rest === null) return null;
    const missing = 8 - head.length - rest.length - tail.length;
    if (missing < 1) return null;
    return [...head, ...Array(missing).fill(0), ...rest, ...tail];
  }
  function isLocalHost(hostname) {
    const host = String(hostname || "").trim().toLowerCase()
      .replace(/^\[|\]$/g, "").replace(/\.$/, "");
    if (!host) return true; // nothing to record
    if (METADATA.has(host) || host.endsWith(".metadata.google.internal")) return false;
    const g = ipv6Groups(host);
    if (g) {
      // fd00:ec2::254 in any spelling is metadata, never local.
      if (g[0] === 0xfd00 && g[1] === 0x0ec2 && g.slice(2, 7).every((x) => x === 0) && g[7] === 0x254) return false;
      const mapped = (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff)
        || (g.slice(0, 4).every((x) => x === 0) && g[4] === 0xffff && g[5] === 0);
      if (mapped) {
        const v4 = `${(g[6] >> 8) & 0xff}.${g[6] & 0xff}.${(g[7] >> 8) & 0xff}.${g[7] & 0xff}`;
        if (METADATA.has(v4)) return false;
        return isLocalHost(v4);
      }
      if (g.every((x) => x === 0)) return true;
      if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return true;
      return (g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfe80;
    }
    if (ownHosts.has(host)) return true;
    if (host === "localhost" || host.endsWith(".localhost")) return true;
    if (host.endsWith(".local") || host.endsWith(".internal")) return true;
    const v4 = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(host);
    if (v4) {
      const [a, b] = [Number(v4[1]), Number(v4[2])];
      return a === 127 || a === 10
        || (a === 172 && b >= 16 && b <= 31)
        || (a === 192 && b === 168);
    }
    if (!host.includes(".")) return true; // single-label service name
    return false;
  }
  function hostOf(input) {
    try {
      const raw = typeof input === "string"
        ? input
        : (input && typeof input.url === "string" ? input.url : String(input || ""));
      if (!raw || (raw.startsWith("/") && !raw.startsWith("//"))) return null;
      return new URL(raw.startsWith("//") ? `https:${raw}` : raw).hostname || null;
    } catch {
      return null;
    }
  }
  const record = (kind, host) => {
    if (!host || isLocalHost(host)) return;
    try {
      fs.appendFileSync(logPath, `${JSON.stringify({ kind, host, pid: process.pid })}\n`);
    } catch { /* recorder must never break the server under test */ }
  };

  const realFetch = globalThis.fetch;
  if (typeof realFetch === "function") {
    globalThis.fetch = function recordedFetch(input, init) {
      record("fetch", hostOf(input));
      return realFetch.call(this, input, init);
    };
  }

  const realConnect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function recordedConnect(...args) {
    const first = args[0];
    const host = typeof first === "object" && first !== null
      ? (first.host || first.hostname)
      : (typeof args[1] === "string" ? args[1] : null);
    // IPC / unix sockets have a path, not a host: not egress.
    if (host) record("tcp", String(host));
    return realConnect.apply(this, args);
  };

  // DNS: lookup + every resolve* entry point, callback and promises APIs,
  // plus Resolver instances (their methods live on the prototype).
  const DNS_FNS = [
    "lookup", "resolve", "resolve4", "resolve6", "resolveAny", "resolveCaa",
    "resolveCname", "resolveMx", "resolveNaptr", "resolveNs", "resolvePtr",
    "resolveSoa", "resolveSrv", "resolveTxt", "reverse",
  ];
  for (const name of DNS_FNS) {
    if (typeof dns[name] === "function") {
      const real = dns[name];
      dns[name] = function recordedDns(hostname, ...rest) {
        record("dns", String(hostname || ""));
        return real.call(this, hostname, ...rest);
      };
    }
    if (dns.promises && typeof dns.promises[name] === "function") {
      const real = dns.promises[name];
      dns.promises[name] = function recordedDnsPromise(hostname, ...rest) {
        record("dns", String(hostname || ""));
        return real.call(this, hostname, ...rest);
      };
    }
    if (dns.Resolver?.prototype && typeof dns.Resolver.prototype[name] === "function") {
      const real = dns.Resolver.prototype[name];
      dns.Resolver.prototype[name] = function recordedResolver(hostname, ...rest) {
        record("dns", String(hostname || ""));
        return real.call(this, hostname, ...rest);
      };
    }
  }

  // UDP: send(msg, [offset, length,] port, [address,] [cb]) and
  // connect(port, [address,] [cb]).
  const realSend = dgram.Socket.prototype.send;
  dgram.Socket.prototype.send = function recordedSend(...args) {
    const address = args.find((a) => typeof a === "string");
    if (address) record("udp", address);
    return realSend.apply(this, args);
  };
  const realUdpConnect = dgram.Socket.prototype.connect;
  dgram.Socket.prototype.connect = function recordedUdpConnect(...args) {
    const address = args.find((a) => typeof a === "string");
    if (address) record("udp", address);
    return realUdpConnect.apply(this, args);
  };

  // Child processes: only spawns that look like network egress (known
  // network tools, or an external URL/host in the arguments) — the server
  // legitimately spawns local workers, and those are not attempts.
  const NET_TOOLS = new Set([
    "curl", "wget", "nc", "netcat", "ncat", "socat", "ssh", "scp", "sftp",
    "ftp", "telnet", "openssl", "dig", "nslookup", "host", "ping",
  ]);
  function recordChild(command, args) {
    const base = String(command || "").split("/").pop().toLowerCase();
    const flat = [command, ...(Array.isArray(args) ? args : [])].map(String);
    if (NET_TOOLS.has(base)) {
      const urlHost = flat.map(hostOf).find(Boolean);
      record("child", urlHost || flat.find((a) => !a.startsWith("-") && a !== command) || base);
      return;
    }
    for (const arg of flat) {
      const h = hostOf(arg);
      if (h && !isLocalHost(h)) { record("child", h); return; }
    }
  }
  // Patch ChildProcess.prototype.spawn: every spawn/execFile/fork/exec
  // funnels through it, and unlike the module namespace it also catches
  // ESM named imports ({ spawn } from "node:child_process"), whose
  // bindings a preload cannot rewrite.
  const realSpawn = childProcess.ChildProcess?.prototype?.spawn;
  if (typeof realSpawn === "function") {
    childProcess.ChildProcess.prototype.spawn = function recordedSpawn(options) {
      try {
        recordChild(options?.file, options?.args);
      } catch { /* recorder must never break the server under test */ }
      return realSpawn.call(this, options);
    };
  }
}
