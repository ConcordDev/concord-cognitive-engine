// Local approvals: write-apply and exec ALWAYS need one.
//
// An approval is a record in the local config dir, decided by the local CLI
// (`concord-local approvals approve <id>` — a person at this machine) or by a
// verified phone approval token (approval-token.mjs: signed by the locally
// pinned approver key, bound to these exact args, single-use, expiring, and
// delivered only via the server call context — never tool input). Nothing the
// model writes can create or decide one: approval-shaped input fields are
// stripped before they get here. A token that fails verification is recorded
// and the local wait continues; local approval always still works.
//
// Each approval is bound to the hash of the exact args, single-use
// (claimed atomically), and expiring.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { configPaths, ensureConfigDir, readJson, writeJsonAtomic } from './config.mjs';
import { canonicalStringify, sha256Hex } from './receipts.mjs';
import { approvalTrust, claimApprovalTokenJti, verifyApprovalToken } from './approval-token.mjs';
import { ToolError } from './grants.mjs';

export const DEFAULT_APPROVAL_TIMEOUT_MS = 120_000;

function approvalsDir(configDir) {
  const dir = configPaths(configDir).approvalsDir;
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function recordFile(configDir, id) {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new ToolError('bad_approval', 'bad approval id');
  return path.join(approvalsDir(configDir), `${id}.json`);
}

export function approvalArgsHash(kind, workspaceId, args) {
  return sha256Hex(canonicalStringify({ kind, workspaceId, args }));
}

/** Strip terminal escapes / control chars from display strings: a hostile
 * filename must not spoof the approval prompt (`\x1b[2J\nAPPROVED…`). */
export function sanitizeDisplayText(text, max = 500) {
  return String(text ?? '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

export function createApproval(configDir, { kind, grant, summary, detail = {}, args, timeoutMs = DEFAULT_APPROVAL_TIMEOUT_MS }) {
  ensureConfigDir(configDir);
  const now = Date.now();
  const record = {
    id: `appr_${crypto.randomBytes(8).toString('hex')}`,
    kind,
    workspaceId: grant?.id ?? null,
    workspaceName: grant?.name ? sanitizeDisplayText(grant.name, 200) : null,
    summary: sanitizeDisplayText(summary),
    detail,
    argsHash: approvalArgsHash(kind, grant?.id ?? null, args),
    status: 'pending',
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + timeoutMs).toISOString(),
    decidedAt: null,
    decidedBy: null,
  };
  writeJsonAtomic(recordFile(configDir, record.id), record);
  return record;
}

export function getApproval(configDir, id) {
  return readJson(recordFile(configDir, id), null);
}

export function listApprovals(configDir, { status = null } = {}) {
  const dir = approvalsDir(configDir);
  const out = [];
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    const rec = readJson(path.join(dir, name), null);
    if (!rec) continue;
    if (rec.status === 'pending' && Date.parse(rec.expiresAt) <= Date.now()) {
      rec.status = 'expired';
      writeJsonAtomic(path.join(dir, name), rec);
    }
    if (!status || rec.status === status) out.push(rec);
  }
  return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** Decide a pending approval. This is the local CLI's job, nobody else's. */
export function decideApproval(configDir, id, decision, decidedBy = 'local-cli') {
  if (!['approved', 'rejected'].includes(decision)) throw new ToolError('bad_approval', 'decision must be approved|rejected');
  const rec = getApproval(configDir, id);
  if (!rec) throw new ToolError('bad_approval', `no approval ${id}`);
  if (rec.status !== 'pending') throw new ToolError('bad_approval', `approval ${id} is already ${rec.status}`);
  if (Date.parse(rec.expiresAt) <= Date.now()) {
    rec.status = 'expired';
    writeJsonAtomic(recordFile(configDir, id), rec);
    throw new ToolError('approval_expired', `approval ${id} expired before it was decided`);
  }
  rec.status = decision;
  rec.decidedAt = new Date().toISOString();
  rec.decidedBy = decidedBy;
  writeJsonAtomic(recordFile(configDir, id), rec);
  return rec;
}

/**
 * Create an approval and wait for the local decision.
 * Resolves { approved:true, approvalId } or throws ToolError with
 * approval_rejected / approval_timeout / approval_expired.
 * On approval the record is claimed single-use before returning, and the
 * args hash is re-verified against what was asked.
 */
export async function requestApproval(configDir, { kind, grant, summary, detail, args, timeoutMs = DEFAULT_APPROVAL_TIMEOUT_MS, pollMs = 200, onPending = null, remoteApprovalToken = null, approvalTrust: trust = null, remoteApprovalQueue = null }) {
  const record = createApproval(configDir, { kind, grant, summary, detail, args, timeoutMs });
  if (onPending) onPending(record);
  // Phone queue (server contract): daemon posts the pending approval, the
  // person decides on phone/web, token comes back exactly once. Runs beside
  // the local wait; either path can decide, policy refusal decides against.
  let queueOutcome = null;
  let queueSettled = false;
  if (remoteApprovalQueue) {
    Promise.resolve()
      .then(() => remoteApprovalQueue(record))
      .then((outcome) => { queueOutcome = outcome; queueSettled = true; })
      .catch((err) => { queueOutcome = { unavailable: err.message }; queueSettled = true; });
  }
  const consumeRemote = (serverApprovalId) => {
    try { remoteApprovalQueue?.consume?.(serverApprovalId); } catch { /* best effort */ }
  };
  if (remoteApprovalToken) {
    const verdict = verifyApprovalToken(remoteApprovalToken, {
      // No approvalId binding here: a context-attached token binds the
      // server's approval id, not this local record. Queue flow binds it.
      expect: { kind, workspaceId: grant?.id ?? null, argsHash: record.argsHash },
      trust: trust ?? approvalTrust(configDir),
    });
    if (verdict.valid && claimApprovalTokenJti(configDir, verdict.payload.jti)) {
      decideApproval(configDir, record.id, 'approved', 'phone-approval-token');
      claimApproval(configDir, record.id);
      return { approved: true, approvalId: record.id, via: 'phone-approval-token' };
    }
    // Invalid/replayed token: record why, keep waiting for the local person.
    const reason = verdict.valid ? 'replayed' : verdict.reason;
    const rec = getApproval(configDir, record.id);
    if (rec && rec.status === 'pending') {
      rec.remoteApprovalRejected = reason;
      writeJsonAtomic(recordFile(configDir, record.id), rec);
    }
  }
  const deadline = Date.parse(record.expiresAt);
  for (;;) {
    if (queueSettled && queueOutcome && !queueOutcome.handled) {
      queueOutcome.handled = true;
      if (queueOutcome.policyForbidden) {
        const rec = getApproval(configDir, record.id);
        if (rec?.status === 'pending') {
          rec.status = 'rejected'; rec.decidedBy = 'institution-policy';
          rec.decidedAt = new Date().toISOString();
          writeJsonAtomic(recordFile(configDir, record.id), rec);
        }
        throw new ToolError('policy_forbidden',
          'institution policy forbids this action; local approval cannot override it');
      }
      if (queueOutcome.rejected) {
        decideApproval(configDir, record.id, 'rejected', 'phone-approval');
        throw new ToolError('approval_rejected', `phone user rejected: ${summary}`);
      }
      if (queueOutcome.token) {
        const verdict = verifyApprovalToken(queueOutcome.token, {
          expect: {
            kind, workspaceId: grant?.id ?? null, argsHash: record.argsHash,
            approvalId: queueOutcome.serverApprovalId,
          },
          trust: trust ?? approvalTrust(configDir),
        });
        const claimed = verdict.valid
          && claimApprovalTokenJti(configDir, verdict.payload.jti)
          && claimApprovalTokenJti(configDir, `approval:${queueOutcome.serverApprovalId}`);
        consumeRemote(queueOutcome.serverApprovalId);
        if (claimed) {
          decideApproval(configDir, record.id, 'approved', 'phone-approval-token');
          claimApproval(configDir, record.id);
          return { approved: true, approvalId: record.id, via: 'phone-approval-token' };
        }
        const rec = getApproval(configDir, record.id);
        if (rec?.status === 'pending') {
          rec.remoteApprovalRejected = verdict.valid ? 'replayed' : verdict.reason;
          writeJsonAtomic(recordFile(configDir, record.id), rec);
        }
      } else if (queueOutcome.unavailable) {
        const rec = getApproval(configDir, record.id);
        if (rec?.status === 'pending') {
          rec.remoteApprovalUnavailable = String(queueOutcome.unavailable).slice(0, 200);
          writeJsonAtomic(recordFile(configDir, record.id), rec);
        }
      }
    }
    const current = getApproval(configDir, record.id);
    if (current?.status === 'approved') {
      if (current.argsHash !== approvalArgsHash(kind, grant?.id ?? null, args)) {
        throw new ToolError('approval_mismatch', 'approval was for different arguments');
      }
      claimApproval(configDir, record.id);
      return { approved: true, approvalId: record.id, via: current.decidedBy ?? 'local-cli' };
    }
    if (current?.status === 'rejected') {
      throw new ToolError('approval_rejected', `local user rejected: ${summary}`);
    }
    if (Date.now() >= deadline) {
      const latest = getApproval(configDir, record.id);
      if (latest?.status === 'pending') {
        latest.status = 'expired';
        writeJsonAtomic(recordFile(configDir, record.id), latest);
      }
      const tokenNote = latest?.remoteApprovalRejected
        ? ` (phone approval token rejected: ${latest.remoteApprovalRejected})` : '';
      throw new ToolError('approval_timeout', `no local approval within ${Math.round(timeoutMs / 1000)}s for: ${summary}${tokenNote}`);
    }
    await new Promise((r) => setTimeout(r, Math.min(pollMs, Math.max(10, deadline - Date.now()))));
  }
}

/** Single-use claim: exclusive marker file; a second claim fails. */
export function claimApproval(configDir, id) {
  const marker = path.join(approvalsDir(configDir), `${id}.claimed`);
  try {
    fs.writeFileSync(marker, `${new Date().toISOString()}\n`, { mode: 0o600, flag: 'wx' });
  } catch {
    throw new ToolError('approval_reused', 'approval already used');
  }
  const rec = getApproval(configDir, id);
  if (rec) {
    rec.status = 'consumed';
    writeJsonAtomic(recordFile(configDir, id), rec);
  }
  return true;
}
