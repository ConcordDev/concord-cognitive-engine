#!/usr/bin/env node
// Concord Local CLI — the local person's controls. Approvals decided here
// are the only approvals that exist; the server/model cannot self-approve.
import { createInterface } from 'node:readline/promises';
import { isPaused, loadDevice, resolveConfigDir, saveDevice, setPaused, VERSION } from '../lib/config.mjs';
import { pairDevice } from '../lib/client.mjs';
import { createDaemon } from '../lib/daemon.mjs';
import { addGrant, listGrants, MODES, publicGrant, removeGrant } from '../lib/grants.mjs';
import { decideApproval, getApproval, listApprovals } from '../lib/approvals.mjs';
import { addPrinter, findPrinter, heartbeatPrinter, listPrinters, removePrinter, setMaterial, setSlicer, executePrinterTool } from '../lib/printers.mjs';
import { CONNECTORS } from '../lib/printer-connectors.mjs';
import { rollbackSnapshot } from '../lib/tools.mjs';
import { checkForUpdate } from '../lib/update.mjs';

const argv = process.argv.slice(2);
let configDir = resolveConfigDir();
let jsonOut = false;
const args = [];
for (let i = 0; i < argv.length; i += 1) {
  if (argv[i] === '--config-dir') { configDir = resolveConfigDir(argv[++i]); }
  else if (argv[i] === '--json') jsonOut = true;
  else args.push(argv[i]);
}

function out(value, human) {
  if (jsonOut) console.log(JSON.stringify(value, null, 2));
  else console.log(human ?? JSON.stringify(value, null, 2));
}

function flag(name) {
  const idx = args.indexOf(name);
  return idx >= 0 ? args[idx + 1] : undefined;
}
const hasFlag = (name) => args.includes(name);
const positional = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && ['--server', '--name', '--mode', '--manifest', '--size', '--model', '--serial', '--family'].includes(args[i - 1])));

const HELP = `concord-local ${VERSION} — paired local companion for Concord

  pair <code> --server URL [--name NAME]   pair this device with Concord
  grant add <folder> [--name NAME] [--mode ${MODES.join('|')}] [--exec]
                     [--strict-hardlink] [--no-sandbox]
  grant list
  grant remove <id|name>
  pause | resume                          local kill switch (works offline)
  status
  approvals list
  approvals approve <id> | reject <id>    decide a pending write/exec
  approvals trust-key <base64-pubkey>     pin the phone-approval approver key
  update check --manifest URL             verify signed update manifest
  printer add <${Object.keys(CONNECTORS).join('|')}> <address> --size 220x220x250
                     [--name NAME] [--model MODEL] [--serial SN] [--centre-origin]
  printer slicer <printer> <slicer program> [--family prusa|orca]
  printer material <printer> <PLA> <settings file> [more files]
  printer list | status <printer> | remove <printer>
  rollback <snapshotId>                   restore a pre-write snapshot
  run [--once]                            run the daemon (outbound-only)

Global: --config-dir DIR (default ~/.concord-local), --json`;

/** Ask for a code at the keyboard, so it stays out of the command history. */
async function askFor(what) {
  if (process.env.CONCORD_PRINTER_CODE !== undefined) return process.env.CONCORD_PRINTER_CODE;
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try { return (await rl.question(`${what}: `)).trim(); } finally { rl.close(); }
}

const describePrinter = (p) => {
  const h = heartbeatPrinter(p);
  return `${p.id}  ${p.name}  ${CONNECTORS[p.kind].label}  ${p.bedMm.join(' x ')} mm  ${!h.canSlice ? 'no slicer set up' : h.materials.length ? `prints ${h.materials.join(', ')}` : 'no materials set up'}`;
};

async function printerCommand(sub) {
  const which = positional[2];
  if (sub === 'add') {
    const c = CONNECTORS[which];
    if (!c || !positional[3] || !flag('--size')) {
      throw new Error(`usage: concord-local printer add <family> <address> --size 220x220x250\n${Object.entries(CONNECTORS).map(([k, v]) => `  ${k.padEnd(11)}${v.examples}${v.needs.serial ? ' (also --serial SN)' : ''}`).join('\n')}`);
    }
    const code = await askFor(`${c.needs.codeName}${c.needs.code === 'optional' ? ' (press Enter if it has none)' : ''}`);
    const { printer, status } = await addPrinter(configDir, {
      kind: which, address: positional[3], code, name: flag('--name'), model: flag('--model'), serial: flag('--serial'), bed: flag('--size'), centreOrigin: hasFlag('--centre-origin'),
    });
    out({ printer: heartbeatPrinter(printer), status }, `Added ${printer.name}. It answered: ${status.state}.\nNext: concord-local printer slicer "${printer.name}" <path to your slicer>`);
  } else if (sub === 'list') {
    const all = listPrinters(configDir);
    out(all.map(heartbeatPrinter), all.length ? all.map(describePrinter).join('\n') : 'No printers set up.');
  } else if (sub === 'status') {
    const { result } = await executePrinterTool({ configDir, tool: 'printer_status', input: { printerId: findPrinter(configDir, which).id } });
    if (!result.ok) throw new Error(result.message);
    const s = result.status;
    out(result, `${result.printer}: ${s.state}${s.file ? `, ${s.file}` : ''}${s.progress === null ? '' : `, ${Math.round(s.progress * 100)}%`}${s.message ? `\n${s.message}` : ''}`);
  } else if (sub === 'slicer') {
    const p = setSlicer(configDir, which, positional[3], flag('--family'));
    out(heartbeatPrinter(p), `${p.name} uses ${p.slicer.app} (${p.slicer.family}).\nNext: concord-local printer material "${p.name}" PLA <settings file saved from your slicer>`);
  } else if (sub === 'material') {
    const p = setMaterial(configDir, which, positional[3], positional.slice(4));
    out(heartbeatPrinter(p), describePrinter(p));
  } else if (sub === 'remove') {
    const p = removePrinter(configDir, which);
    out({ removed: p.id }, `Removed ${p.name} and forgot its code.`);
  } else throw new Error('usage: concord-local printer add|slicer|material|list|status|remove');
}

async function main() {
  const [cmd, sub] = positional;
  switch (cmd) {
    case 'pair': {
      const code = positional[1];
      const server = flag('--server');
      if (!code || !server) throw new Error('usage: concord-local pair <code> --server URL');
      const device = await pairDevice({ configDir, server, code, deviceName: flag('--name') });
      out(
        { paired: true, deviceId: device.deviceId, userId: device.userId, server: device.server, storageKind: device.storageKind },
        `Paired as device ${device.deviceId} (key storage: ${device.storageKind}).\nNext: concord-local grant add <folder>`,
      );
      break;
    }
    case 'grant': {
      if (sub === 'add') {
        const grant = addGrant(configDir, {
          path: positional[2], name: flag('--name'), mode: flag('--mode') ?? undefined, exec: hasFlag('--exec'),
          strictHardlink: hasFlag('--strict-hardlink') ? true
            : hasFlag('--allow-hardlink') ? false : undefined,
          sandbox: hasFlag('--no-sandbox') ? 'off'
            : hasFlag('--sandbox') ? 'auto' : undefined,
        });
        out(grant, `Granted "${grant.name}" (${grant.id}) ${grant.root}\n  mode=${grant.mode} exec=${grant.exec}`
          + ` strictHardlink=${Boolean(grant.strictHardlink)} sandbox=${grant.sandbox ?? 'auto'}`);
      } else if (sub === 'list') {
        const grants = listGrants(configDir);
        out(grants, grants.length
          ? grants.map((g) => `${g.id}  ${g.name}  mode=${g.mode} exec=${g.exec}`
            + ` strictHardlink=${Boolean(g.strictHardlink)} sandbox=${g.sandbox ?? 'auto'}  ${g.root}`).join('\n')
          : 'No workspaces granted.');
      } else if (sub === 'remove') {
        removeGrant(configDir, positional[2]);
        out({ removed: positional[2] }, `Removed grant ${positional[2]}.`);
      } else throw new Error('usage: concord-local grant add|list|remove');
      break;
    }
    case 'printer':
      await printerCommand(sub);
      break;
    case 'pause':
      setPaused(configDir, true);
      out({ paused: true }, 'Paused. No tool calls will execute on this device until: concord-local resume');
      break;
    case 'resume':
      setPaused(configDir, false);
      out({ paused: false }, 'Resumed.');
      break;
    case 'status': {
      const device = loadDevice(configDir);
      const status = {
        version: VERSION,
        configDir,
        paired: Boolean(device?.deviceId && !device?.revokedAt),
        deviceId: device?.deviceId ?? null,
        server: device?.server ?? null,
        storageKind: device?.storageKind ?? null,
        revokedAt: device?.revokedAt ?? null,
        paused: isPaused(configDir),
        grants: listGrants(configDir).map(publicGrant),
        pendingApprovals: listApprovals(configDir, { status: 'pending' }).length,
        phoneApprovalKeyPinned: Boolean(device?.approvalPublicKeyB64),
        updateKeyPinned: Boolean(device?.updatePublicKeyB64),
        policy: device?.policy ?? null,
      };
      out(status, [
        `concord-local ${VERSION}  config=${configDir}`,
        status.paired ? `paired: ${status.deviceId} @ ${status.server} (key: ${status.storageKind})` : 'not paired',
        `paused: ${status.paused}  pending approvals: ${status.pendingApprovals}`,
        ...status.grants.map((g) => `  ${g.id} ${g.name} mode=${g.mode} exec=${g.exec} strictHardlink=${g.strictHardlink} sandbox=${g.sandbox}`),
      ].join('\n'));
      break;
    }
    case 'approvals': {
      if (sub === 'list') {
        const pending = listApprovals(configDir, { status: 'pending' });
        out(pending, pending.length
          ? pending.map((a) => `${a.id}  [${a.kind}] ${a.summary}  (expires ${a.expiresAt})`).join('\n')
          : 'No pending approvals.');
      } else if (sub === 'approve' || sub === 'reject') {
        const id = positional[2];
        const rec = getApproval(configDir, id);
        if (!rec) throw new Error(`no approval ${id}`);
        if (!jsonOut) {
          console.log(`[${rec.kind}] ${rec.summary}`);
          // Diff content is untrusted file text: strip terminal escapes
          // so it cannot repaint the prompt the person is deciding on.
          if (rec.detail?.warning) console.log(`WARNING: ${String(rec.detail.warning).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')}`);
          if (rec.detail?.diff) console.log(rec.detail.diff.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, ' '));
          if (rec.detail?.command) console.log(`command: ${rec.detail.command.join(' ')}  (cwd: ${rec.detail.cwd})`);
          if (rec.detail?.sandbox) {
            console.log(rec.detail.sandbox.applied
              ? `sandbox: ${rec.detail.sandbox.kind} (applied)`
              : `sandbox: NONE (${rec.detail.sandbox.reason}) — runs with your full OS access`);
          }
        }
        const decided = decideApproval(configDir, id, sub === 'approve' ? 'approved' : 'rejected');
        out(decided, `${sub === 'approve' ? 'Approved' : 'Rejected'} ${id}.`);
      } else if (sub === 'trust-key') {
        const pubkey = positional[2];
        if (!pubkey || Buffer.from(pubkey, 'base64').length !== 32) {
          throw new Error('usage: concord-local approvals trust-key <raw 32-byte Ed25519 public key, base64>');
        }
        const device = loadDevice(configDir) ?? {};
        saveDevice(configDir, { ...device, approvalPublicKeyB64: pubkey });
        out({ approvalPublicKeyPinned: true },
          'Phone-approval approver key pinned. Signed, args-bound, single-use tokens from that key can now satisfy write/exec approvals; local approval still works.');
      } else throw new Error('usage: concord-local approvals list|approve|reject|trust-key');
      break;
    }
    case 'update': {
      if (sub !== 'check') throw new Error('usage: concord-local update check --manifest URL');
      const result = await checkForUpdate({ configDir, manifestUrl: flag('--manifest') });
      out(result, result.updateAvailable
        ? `Update available: ${result.currentVersion} -> ${result.latestVersion} (manifest signature verified)`
          + (result.artifact ? `\nArtifact: ${result.artifact.url}\nsha256: ${result.artifact.sha256}` : '\nNo artifact for this platform in the manifest.')
        : `Up to date (${result.currentVersion}; manifest signature verified).`);
      break;
    }
    case 'rollback': {
      const result = rollbackSnapshot(configDir, listGrants(configDir), positional[1]);
      out(result, `Rolled back ${result.path} from ${result.snapshotId}.`);
      break;
    }
    case 'run': {
      const daemon = createDaemon({
        configDir,
        logger: (line) => console.error(line),
        approvalTimeoutMs: process.env.CONCORD_LOCAL_APPROVAL_TIMEOUT_MS
          ? Number(process.env.CONCORD_LOCAL_APPROVAL_TIMEOUT_MS) : undefined,
      });
      // A print being handed over is left to finish; a second Ctrl+C ends it now.
      process.on('SIGINT', () => { if (daemon.stopped) process.exit(130); daemon.stop(); });
      process.on('SIGTERM', () => daemon.stop());
      if (hasFlag('--once')) {
        const hb = await daemon.heartbeat();
        const poll = hb.revoked ? hb : await daemon.pollOnce();
        out({ heartbeat: hb, poll: { ok: poll.ok, paused: poll.paused ?? false, revoked: poll.revoked ?? false, callId: poll.call?.id ?? null } });
        daemon.stop();
      } else {
        await daemon.start();
      }
      break;
    }
    case undefined:
    case 'help':
    case '--help':
      console.log(HELP);
      break;
    default:
      throw new Error(`unknown command: ${cmd}\n\n${HELP}`);
  }
}

main().catch((err) => {
  console.error(`concord-local: ${err.message}`);
  process.exitCode = 1;
});
