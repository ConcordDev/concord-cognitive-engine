// Tool implementations, enforced on-device regardless of what the server
// or model asserts: grants, never-list, realpath containment, approval
// gates, snapshots, exec allowlist. Server proposes; device disposes.
//
// Tools (pinned protocol):
//   file_read    {op:list|read|search, path, query, workspaceId?}
//   data_analyze {path, workspaceId?}
//                CSV/JSON aggregates ONLY (no raw rows/values ever);
//                read-class, no approval, allowed in read mode
//   file_read    {op:read-binary-open, path} -> approval-gated binary
//                read-back session {readToken,totalBytes,sha256};
//                {op:read-binary-chunk, path, readToken, offset, length?}
//                hash-verified 256 KiB chunks, 32 MiB cap, token bound
//                to grant+path+sha256, expiring; never-list applies
//   file_write   {op:propose|write, path, content, workspaceId?}
//                propose = diff only; write = apply, local approval always
//                {op:propose-patch|apply-patch, path, baseHash (required),
//                 patch:{version:1,hunks:[...]} | patchText:<unified diff>}
//                exact-context patch, conflict-stop, same approval gate
//                {op:propose-binary-chunk, path, transferId, chunkIndex,
//                 chunkCount, totalBytes, sha256, chunkSha256, dataBase64}
//                {op:write-binary, path, transferId, sha256, totalBytes}
//                chunked binary transfer staged under the config dir;
//                write-binary applies behind approval like text write
//   code_execute {command:[argv...], cwd?, timeoutMs?, workspaceId?}
//                argv only, no shell, local approval always; runs
//                through a feature-detected sandbox wrapper when one
//                is present (sandbox.mjs), labelled in result/receipt
//   local.challenge {nonce, workspaceId}
//                root spot-check: device-signed statement binding
//                {workspaceId, rootHash: sha256(realpath), nonce};
//                the root path itself never leaves the device
//
// Hardlinks: path containment cannot see a hardlink inside the grant
// aliasing a file outside it (same inode, nlink > 1). Reads/search/
// list flag it (`hardlink:true` + warning; content may alias outside
// the grant), write-apply needs an explicit local approval whose
// detail carries the warning (phone tokens cannot satisfy it), and a
// grant with strictHardlink refuses reads of hardlinked files too.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { configPaths, ensureConfigDir, isPaused, readJson, writeJsonAtomic } from './config.mjs';
import { isNeverPath, resolveGrant, resolveInGrant, ToolError } from './grants.mjs';
import { requestApproval, DEFAULT_APPROVAL_TIMEOUT_MS } from './approvals.mjs';
import { createReceipt, sha256Hex, stripApprovalFields } from './receipts.mjs';
import { planSandbox, preflightSandbox } from './sandbox.mjs';
import { profileDataBuffer, MAX_DATA_FILE_BYTES } from './data-profile.mjs';
import { resolvePatch } from './patch.mjs';

export const MAX_FILE_BYTES = 1024 * 1024; // 1 MiB read/write cap
export const MAX_LIST_ENTRIES = 1000;
export const MAX_SEARCH_FILES = 2000;
export const MAX_SEARCH_MATCHES = 200;
export const MAX_OUTPUT_BYTES = 256 * 1024;
export const DEFAULT_EXEC_TIMEOUT_MS = 30_000;
export const MAX_EXEC_TIMEOUT_MS = 120_000;

function assertText(buf, relPath) {
  if (buf.subarray(0, 8192).includes(0)) throw new ToolError('binary_file', `${relPath} is binary`);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    throw new ToolError('binary_file', `${relPath} is not valid UTF-8 text`);
  }
}

function readTextFile(absPath, relPath) {
  const st = fs.statSync(absPath);
  if (!st.isFile()) throw new ToolError('not_a_file', `${relPath} is not a file`);
  if (st.size > MAX_FILE_BYTES) throw new ToolError('too_large', `${relPath} is ${st.size} bytes (cap ${MAX_FILE_BYTES})`);
  const buf = fs.readFileSync(absPath);
  return {
    content: assertText(buf, relPath), size: st.size, sha256: sha256Hex(buf),
    mtimeMs: Math.round(st.mtimeMs), mode: st.mode, nlink: st.nlink,
  };
}

// --- hardlinks ---------------------------------------------------------------

export const HARDLINK_WARNING = 'hardlinked file (nlink > 1): its content may alias a file outside the granted workspace; path containment cannot see the other name(s)';

/** Metadata for one stat: flagged only when the inode has other names. */
export function hardlinkMeta(st) {
  const nlink = typeof st?.nlink === 'number' ? st.nlink : 1;
  return nlink > 1
    ? { hardlink: true, nlink, warnings: [HARDLINK_WARNING] }
    : { hardlink: false, nlink };
}

function assertHardlinkReadable(grant, relPath, st) {
  if (grant.strictHardlink && st.nlink > 1) {
    throw new ToolError(
      'hardlink_refused',
      `${relPath} is hardlinked (nlink ${st.nlink}) and workspace "${grant.name}" is strictHardlink; refusing to read content that may alias outside the grant`,
    );
  }
}

// --- file_read ---------------------------------------------------------------

function listDir(grant, input) {
  const { absPath, relPath } = resolveInGrant(grant, input.path ?? '.');
  const st = fs.statSync(absPath);
  if (!st.isDirectory()) throw new ToolError('not_a_directory', `${relPath} is not a directory`);
  const entries = [];
  let truncated = false;
  let hardlinked = 0;
  for (const name of fs.readdirSync(absPath).sort()) {
    const childRel = relPath === '.' ? name : `${relPath}/${name}`;
    if (isNeverPath(childRel)) continue; // existence not leaked
    let child;
    try {
      child = resolveInGrant(grant, childRel);
    } catch {
      continue; // escaping symlink / unreadable: invisible, not an error
    }
    let lst;
    try { lst = fs.lstatSync(path.join(absPath, name)); } catch { continue; }
    let cst;
    try { cst = fs.statSync(child.absPath); } catch { continue; }
    if (entries.length >= MAX_LIST_ENTRIES) { truncated = true; break; }
    const hl = cst.isFile() ? hardlinkMeta(cst) : null;
    if (hl?.hardlink) hardlinked += 1;
    entries.push({
      name,
      path: childRel,
      type: cst.isDirectory() ? 'dir' : cst.isFile() ? 'file' : 'other',
      symlink: lst.isSymbolicLink(),
      ...(cst.isFile() ? { size: cst.size, hardlink: hl.hardlink, ...(hl.hardlink ? { nlink: hl.nlink } : {}) } : {}),
      mtimeMs: Math.round(cst.mtimeMs),
    });
  }
  return {
    ok: true, op: 'list', path: relPath, entries, truncated,
    ...(hardlinked ? { warnings: [`${hardlinked} hardlinked file(s) in this listing: ${HARDLINK_WARNING}`] } : {}),
  };
}

function readFile(grant, input) {
  const { absPath, relPath } = resolveInGrant(grant, input.path);
  assertHardlinkReadable(grant, relPath, fs.statSync(absPath));
  const file = readTextFile(absPath, relPath);
  const hl = hardlinkMeta(file);
  return {
    ok: true, op: 'read', path: relPath, content: file.content, size: file.size,
    sha256: file.sha256, mtimeMs: file.mtimeMs,
    hardlink: hl.hardlink, ...(hl.hardlink ? { nlink: hl.nlink, warnings: hl.warnings } : {}),
  };
}

function searchFiles(grant, input) {
  const query = input.query;
  if (typeof query !== 'string' || query.length === 0 || query.length > 200) {
    throw new ToolError('bad_input', 'search needs a query of 1-200 characters');
  }
  const caseSensitive = input.caseSensitive === true;
  const needle = caseSensitive ? query : query.toLowerCase();
  const start = resolveInGrant(grant, input.path ?? '.');
  const matches = [];
  let filesScanned = 0;
  let truncated = false;
  let hardlinkedScanned = 0;
  let hardlinkedSkipped = 0;

  const scanFile = (absPath, relPath) => {
    if (filesScanned >= MAX_SEARCH_FILES) { truncated = true; return; }
    let st;
    try { st = fs.statSync(absPath); } catch { return; }
    if (grant.strictHardlink && st.nlink > 1) { hardlinkedSkipped += 1; return; }
    let file;
    try { file = readTextFile(absPath, relPath); } catch { return; } // binary/large: skipped
    filesScanned += 1;
    const hl = hardlinkMeta(file);
    if (hl.hardlink) hardlinkedScanned += 1;
    const lines = file.content.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const hay = caseSensitive ? lines[i] : lines[i].toLowerCase();
      if (hay.includes(needle)) {
        matches.push({
          path: relPath, line: i + 1, text: lines[i].slice(0, 300),
          hardlink: hl.hardlink, ...(hl.hardlink ? { nlink: hl.nlink } : {}),
        });
        if (matches.length >= MAX_SEARCH_MATCHES) { truncated = true; return; }
      }
    }
  };

  const walk = (absDir, relDir) => {
    let names;
    try { names = fs.readdirSync(absDir).sort(); } catch { return; }
    for (const name of names) {
      if (truncated && matches.length >= MAX_SEARCH_MATCHES) return;
      const childRel = relDir === '.' ? name : `${relDir}/${name}`;
      if (isNeverPath(childRel)) continue;
      const childAbs = path.join(absDir, name);
      let lst;
      try { lst = fs.lstatSync(childAbs); } catch { continue; }
      if (lst.isSymbolicLink()) continue; // never follow links while walking
      if (lst.isDirectory()) walk(childAbs, childRel);
      else if (lst.isFile()) scanFile(childAbs, childRel);
    }
  };

  const st = fs.statSync(start.absPath);
  if (st.isDirectory()) walk(start.absPath, start.relPath);
  else {
    // A search aimed at one hardlinked file under strictHardlink is a
    // read of that file: refuse outright instead of silently skipping.
    assertHardlinkReadable(grant, start.relPath, st);
    scanFile(start.absPath, start.relPath);
  }
  const warnings = [];
  if (hardlinkedScanned) warnings.push(`${hardlinkedScanned} hardlinked file(s) scanned: ${HARDLINK_WARNING}`);
  if (hardlinkedSkipped) warnings.push(`${hardlinkedSkipped} hardlinked file(s) skipped (strictHardlink)`);
  return {
    ok: true, op: 'search', path: start.relPath, query, matches, filesScanned, truncated,
    ...(warnings.length ? { warnings } : {}),
  };
}

export function fileRead(grant, rawInput) {
  const input = stripApprovalFields(rawInput);
  if (input.op === 'list') return listDir(grant, input);
  if (input.op === 'read') return readFile(grant, input);
  if (input.op === 'search') return searchFiles(grant, input);
  throw new ToolError('bad_input', 'file_read op must be list|read|search|read-binary-open|read-binary-chunk');
}

// --- data_analyze --------------------------------------------------------------

/**
 * Aggregates-only profiling of a CSV/JSON file in the grant
 * (data-profile.mjs). Read-class: no approval, allowed in every mode
 * including read. Never-list/containment via resolveInGrant and the
 * hardlink rules match a plain read (strictHardlink refuses, otherwise
 * flagged) because the content is read on-device even though only
 * aggregates leave it.
 */
export function dataAnalyze(grant, rawInput) {
  const input = stripApprovalFields(rawInput);
  if (typeof input.path !== 'string' || !input.path) {
    throw new ToolError('bad_input', 'data_analyze needs a path');
  }
  const { absPath, relPath } = resolveInGrant(grant, input.path);
  const st = fs.statSync(absPath);
  if (!st.isFile()) throw new ToolError('not_a_file', `${relPath} is not a file`);
  assertHardlinkReadable(grant, relPath, st);
  if (st.size > MAX_DATA_FILE_BYTES) {
    throw new ToolError('too_large', `${relPath} is ${st.size} bytes (cap ${MAX_DATA_FILE_BYTES})`);
  }
  const profile = profileDataBuffer(fs.readFileSync(absPath), relPath, { absPath });
  const hl = hardlinkMeta(st);
  return {
    ok: true,
    op: 'analyze',
    path: relPath,
    format: profile.format,
    status: profile.status ?? 'computed',
    ...(profile.reason ? { reason: profile.reason } : {}),
    ...(profile.tables ? { tables: profile.tables } : {}),
    ...(profile.rowGroups !== undefined ? { rowGroups: profile.rowGroups } : {}),
    rowCount: profile.rowCount,
    columnCount: profile.columnCount,
    columns: profile.columns,
    warnings: [...profile.warnings, ...(hl.hardlink ? [HARDLINK_WARNING] : [])],
    egress: 'aggregates-only',
    rawRowsReturned: false,
    truncated: profile.truncated,
    hardlink: hl.hardlink,
    ...(hl.hardlink ? { nlink: hl.nlink } : {}),
  };
}

// --- diff --------------------------------------------------------------------

/** Small unified-style line diff (LCS, with a prefix/suffix fallback). */
export function makeDiff(relPath, before, after) {
  const a = before === null ? [] : before.split('\n');
  const b = after.split('\n');
  const header = [`--- a/${relPath}`, `+++ b/${relPath}`];
  let body;
  if (a.length * b.length <= 4_000_000) {
    const dp = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
    for (let i = a.length - 1; i >= 0; i -= 1) {
      for (let j = b.length - 1; j >= 0; j -= 1) {
        dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    body = [];
    let i = 0; let j = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { body.push(` ${a[i]}`); i += 1; j += 1; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) { body.push(`-${a[i]}`); i += 1; }
      else { body.push(`+${b[j]}`); j += 1; }
    }
    while (i < a.length) { body.push(`-${a[i]}`); i += 1; }
    while (j < b.length) { body.push(`+${b[j]}`); j += 1; }
  } else {
    let start = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
    let endA = a.length; let endB = b.length;
    while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA -= 1; endB -= 1; }
    body = [
      ...(start ? [` … ${start} unchanged lines`] : []),
      ...a.slice(start, endA).map((l) => `-${l}`),
      ...b.slice(start, endB).map((l) => `+${l}`),
    ];
  }
  let diff = [...header, ...body].join('\n');
  const MAX_DIFF = 64 * 1024;
  if (diff.length > MAX_DIFF) diff = `${diff.slice(0, MAX_DIFF)}\n… diff truncated`;
  return diff;
}

// --- file_write --------------------------------------------------------------

function prepareWrite(grant, input) {
  if (typeof input.path !== 'string' || !input.path) throw new ToolError('bad_input', 'file_write needs a path');
  if (typeof input.content !== 'string') throw new ToolError('bad_input', 'file_write needs string content');
  if (Buffer.byteLength(input.content, 'utf8') > MAX_FILE_BYTES) {
    throw new ToolError('too_large', `content exceeds ${MAX_FILE_BYTES} bytes`);
  }
  const { absPath, relPath } = resolveInGrant(grant, input.path, { mustExist: false });
  let before = null;
  let beforeHash = null;
  let existingMode = null;
  let nlink = 1;
  if (fs.existsSync(absPath)) {
    // Propose/write both read the current content for the diff, so
    // strictHardlink refuses here, before any approval is asked.
    assertHardlinkReadable(grant, relPath, fs.statSync(absPath));
    const file = readTextFile(absPath, relPath);
    before = file.content;
    beforeHash = file.sha256;
    existingMode = file.mode;
    nlink = file.nlink;
  }
  if (input.baseHash !== undefined && input.baseHash !== beforeHash) {
    throw new ToolError('conflict', `${relPath} changed since it was read (baseHash mismatch); re-read and re-propose`);
  }
  return {
    absPath, relPath, before, beforeHash, existingMode, nlink,
    hardlink: nlink > 1,
    afterHash: sha256Hex(Buffer.from(input.content, 'utf8')),
    created: before === null,
  };
}

export function fileWritePropose(grant, rawInput) {
  const input = stripApprovalFields(rawInput);
  if (grant.mode === 'read') {
    throw new ToolError('mode_read_only', `workspace "${grant.name}" is read-only; proposals need read+propose or read+write`);
  }
  const prep = prepareWrite(grant, input);
  return {
    ok: true, op: 'propose', path: prep.relPath, created: prep.created,
    diff: makeDiff(prep.relPath, prep.before, input.content),
    beforeHash: prep.beforeHash, afterHash: prep.afterHash,
    bytes: Buffer.byteLength(input.content, 'utf8'),
    hardlink: prep.hardlink,
    ...(prep.hardlink
      ? {
        nlink: prep.nlink,
        warnings: [`${HARDLINK_WARNING}; applying this write needs explicit local approval acknowledging the hardlink`],
      }
      : {}),
  };
}

function snapshotBefore(configDir, grant, prep) {
  const dir = configPaths(configDir).snapshotsDir;
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const snapshotId = `snap_${crypto.randomBytes(8).toString('hex')}`;
  const meta = {
    snapshotId, workspaceId: grant.id, path: prep.relPath,
    existed: !prep.created, beforeHash: prep.beforeHash,
    createdAt: new Date().toISOString(),
  };
  if (!prep.created) {
    fs.writeFileSync(path.join(dir, `${snapshotId}.bin`), prep.before, { mode: 0o600 });
  }
  writeJsonAtomic(path.join(dir, `${snapshotId}.json`), meta);
  return snapshotId;
}

/** Restore a pre-write snapshot (local CLI). Path re-checked against grants. */
export function rollbackSnapshot(configDir, grants, snapshotId) {
  if (!/^[A-Za-z0-9_-]+$/.test(snapshotId)) throw new ToolError('bad_snapshot', 'bad snapshot id');
  const dir = configPaths(configDir).snapshotsDir;
  const meta = readJson(path.join(dir, `${snapshotId}.json`), null);
  if (!meta) throw new ToolError('bad_snapshot', `no snapshot ${snapshotId}`);
  const grant = grants.find((g) => g.id === meta.workspaceId);
  if (!grant) throw new ToolError('no_grant', 'snapshot workspace is no longer granted');
  const { absPath, relPath } = resolveInGrant(grant, meta.path, { mustExist: false });
  if (!meta.existed) {
    try { fs.unlinkSync(absPath); } catch { /* already gone */ }
    return { ok: true, snapshotId, path: relPath, restored: 'deleted-created-file' };
  }
  const content = fs.readFileSync(path.join(dir, `${snapshotId}.bin`));
  if (sha256Hex(content) !== meta.beforeHash) throw new ToolError('snapshot_corrupt', 'snapshot content hash mismatch');
  // Temp + rename, never truncate in place: if the target has become
  // hardlinked since the snapshot, writing through it would modify
  // the file outside the grant that shares the inode.
  const tmp = path.join(path.dirname(absPath), `.concord-local-tmp-${crypto.randomBytes(6).toString('hex')}`);
  try {
    fs.writeFileSync(tmp, content, { mode: 0o600, flag: 'wx' });
    fs.renameSync(tmp, absPath);
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch { /* absent */ }
    throw new ToolError('write_failed', `rollback failed: ${err.message}`);
  }
  return { ok: true, snapshotId, path: relPath, restoredHash: meta.beforeHash };
}

export async function fileWriteApply(grant, rawInput, ctx) {
  const input = stripApprovalFields(rawInput);
  if (grant.mode !== 'read+write') {
    throw new ToolError('mode_no_write', `workspace "${grant.name}" is ${grant.mode}; applying writes needs read+write (propose is available)`);
  }
  const prep = prepareWrite(grant, input);
  const diff = makeDiff(prep.relPath, prep.before, input.content);
  // Hardlinked target: the write is refused unless a person at this
  // machine explicitly approves an approval whose detail carries the
  // hardlink warning. Phone tokens/queue cannot satisfy it — the
  // acknowledgement is local-only, and the hardlink state is bound
  // into the approval args hash so the approval cannot be replayed
  // against a differently-linked file.
  const approval = await requestApproval(ctx.configDir, {
    remoteApprovalToken: prep.hardlink ? null : (ctx.remoteApprovalToken ?? null),
    remoteApprovalQueue: prep.hardlink ? null : (ctx.remoteApprovalQueue ?? null),
    kind: 'file_write',
    grant,
    summary: `${prep.created ? 'Create' : 'Write'} ${prep.relPath} in ${grant.name}`
      + (prep.hardlink ? ' (HARDLINKED file — read the warning)' : ''),
    detail: {
      path: prep.relPath, created: prep.created, beforeHash: prep.beforeHash,
      afterHash: prep.afterHash, diff,
      ...(ctx.patchMeta ? { patch: ctx.patchMeta } : {}),
      hardlink: prep.hardlink,
      ...(prep.hardlink
        ? {
          nlink: prep.nlink,
          warning: `${HARDLINK_WARNING}. Approving acknowledges this: the write replaces the name inside the workspace (atomic rename), it does not write through to the outside name, but the diff above was read from content that may be the outside file's.`,
          requiresLocalAcknowledgement: true,
        }
        : {}),
    },
    // Args shape is a pinned protocol surface (phone tokens are minted
    // against it): plain writes keep the exact historical shape;
    // hardlink fields appear only for hardlinked writes, which phone
    // tokens cannot satisfy anyway.
    args: {
      op: ctx.patchMeta ? 'apply-patch' : 'write', path: prep.relPath,
      beforeHash: prep.beforeHash, afterHash: prep.afterHash,
      ...(ctx.patchMeta ? { patchHash: ctx.patchMeta.patchHash } : {}),
      ...(prep.hardlink ? { hardlink: true, nlink: prep.nlink } : {}),
    },
    timeoutMs: ctx.approvalTimeoutMs ?? DEFAULT_APPROVAL_TIMEOUT_MS,
    onPending: ctx.onApprovalPending,
  });
  if (isPaused(ctx.configDir)) throw new ToolError('paused', 'Concord Local is paused on this device');
  // Conflict-stop: the file must not have moved while approval was pending.
  const nowHash = fs.existsSync(prep.absPath) ? sha256Hex(fs.readFileSync(prep.absPath)) : null;
  if (nowHash !== prep.beforeHash) {
    throw new ToolError('conflict', `${prep.relPath} changed while approval was pending; nothing written`);
  }
  // Link-count stop: a file that became hardlinked (or gained links)
  // while approval was pending was not the file the approver saw.
  const nowNlink = fs.existsSync(prep.absPath) ? fs.statSync(prep.absPath).nlink : 1;
  if (nowNlink !== prep.nlink) {
    throw new ToolError(
      'hardlink_unacknowledged',
      `${prep.relPath} link count changed while approval was pending (nlink ${prep.nlink} -> ${nowNlink}); nothing written — re-propose so the hardlink state is approved explicitly`,
    );
  }
  const snapshotId = snapshotBefore(ctx.configDir, grant, prep);
  const tmp = path.join(path.dirname(prep.absPath), `.concord-local-tmp-${crypto.randomBytes(6).toString('hex')}`);
  try {
    fs.writeFileSync(tmp, input.content, { mode: prep.existingMode ? prep.existingMode & 0o777 : 0o644, flag: 'wx' });
    fs.renameSync(tmp, prep.absPath);
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch { /* absent */ }
    throw new ToolError('write_failed', `write failed: ${err.message}`);
  }
  // Verify-after-write; roll back on mismatch.
  const writtenHash = sha256Hex(fs.readFileSync(prep.absPath));
  if (writtenHash !== prep.afterHash) {
    rollbackSnapshot(ctx.configDir, [grant], snapshotId);
    throw new ToolError('verify_failed', 'written content did not verify; rolled back from snapshot');
  }
  return {
    ok: true, op: 'write', path: prep.relPath, created: prep.created, diff,
    beforeHash: prep.beforeHash, afterHash: prep.afterHash, snapshotId,
    bytes: Buffer.byteLength(input.content, 'utf8'),
    hardlink: prep.hardlink,
    ...(prep.hardlink ? { nlink: prep.nlink, warnings: [HARDLINK_WARNING] } : {}),
    approvalVia: approval.via, approvalId: approval.approvalId,
  };
}


// --- file_write: patch ops ---------------------------------------------------
//
// A patch edits one existing text file. baseHash is REQUIRED (the
// sha256 the caller read): a patch computed against stale content is
// a conflict-stop before any diff is shown, and the approval binds
// beforeHash+afterHash+patchHash. Propose shows the exact resulting
// diff; apply rides the identical approval/snapshot/rollback path as
// a full-content write — there is no second, weaker write gate.

function preparePatch(grant, input) {
  if (typeof input.path !== 'string' || !input.path) throw new ToolError('bad_input', 'patch op needs a path');
  if (typeof input.baseHash !== 'string' || !/^[0-9a-f]{64}$/i.test(input.baseHash)) {
    throw new ToolError('bad_input', 'patch op needs baseHash (sha256 of the file content the patch was computed against); re-read the file first');
  }
  const { absPath, relPath } = resolveInGrant(grant, input.path);
  assertHardlinkReadable(grant, relPath, fs.statSync(absPath));
  const file = readTextFile(absPath, relPath);
  if (file.sha256 !== input.baseHash.toLowerCase()) {
    throw new ToolError('conflict', `${relPath} changed since it was read (baseHash mismatch); re-read and re-propose the patch`);
  }
  const { after, patch, patchHash } = resolvePatch(file.content, input, relPath);
  if (after === file.content) throw new ToolError('bad_patch', 'patch produces no change');
  if (Buffer.byteLength(after, 'utf8') > MAX_FILE_BYTES) {
    throw new ToolError('too_large', `patched content exceeds ${MAX_FILE_BYTES} bytes`);
  }
  return { relPath, after, patch, patchHash, baseHash: file.sha256 };
}

export function fileWriteProposePatch(grant, rawInput) {
  const input = stripApprovalFields(rawInput);
  if (grant.mode === 'read') {
    throw new ToolError('mode_read_only', `workspace "${grant.name}" is read-only; proposals need read+propose or read+write`);
  }
  const prep = preparePatch(grant, input);
  const proposed = fileWritePropose(grant, {
    path: prep.relPath, content: prep.after, baseHash: prep.baseHash,
  });
  return {
    ...proposed, op: 'propose-patch', patchHash: prep.patchHash,
    hunkCount: prep.patch.hunks.length, applied: false,
  };
}

export async function fileWriteApplyPatch(grant, rawInput, ctx) {
  const input = stripApprovalFields(rawInput);
  if (grant.mode !== 'read+write') {
    throw new ToolError('mode_no_write', `workspace "${grant.name}" is ${grant.mode}; applying patches needs read+write (propose-patch is available)`);
  }
  const prep = preparePatch(grant, input);
  const applied = await fileWriteApply(grant, {
    path: prep.relPath, content: prep.after, baseHash: prep.baseHash,
  }, { ...ctx, patchMeta: { patchHash: prep.patchHash, hunkCount: prep.patch.hunks.length } });
  return {
    ...applied, op: 'apply-patch', patchHash: prep.patchHash,
    hunkCount: prep.patch.hunks.length, applied: true,
  };
}

// --- file_read: chunked binary read-back -------------------------------------
//
// Reading binary OUT is an exfiltration-shaped act, so it is gated
// harder than text read: read-binary-open always asks local approval
// bound to {path,totalBytes,sha256} (manifest, no fake preview), then
// mints a short-lived read token (stored hashed, bound to
// grant+path+sha256) that chunk reads must present. Every chunk
// re-verifies the whole-file hash first — if the file changed since
// approval, the session is dead (conflict), never a silent read of
// different bytes than the approver saw named. Caps mirror binary
// write: 32 MiB total, 256 KiB chunks (base64 fits the result cap).

export const MAX_BINARY_READ_BYTES = 32 * 1024 * 1024;
export const MAX_BINARY_READ_CHUNK_BYTES = 256 * 1024;
export const BINARY_READ_TOKEN_TTL_MS = 60 * 60 * 1000;

function binaryReadSessionsPath(configDir) {
  return path.join(configDir, 'binary-read-sessions.json');
}
function loadBinaryReadSessions(configDir) {
  const raw = readJson(binaryReadSessionsPath(configDir), null);
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
}
function saveBinaryReadSessions(configDir, sessions) {
  ensureConfigDir(configDir);
  writeJsonAtomic(binaryReadSessionsPath(configDir), sessions);
}
function pruneBinaryReadSessions(sessions) {
  const now = Date.now();
  for (const [k, v] of Object.entries(sessions)) {
    if (!v || typeof v.expiresAt !== 'number' || v.expiresAt <= now) delete sessions[k];
  }
  return sessions;
}

function statBinaryTarget(grant, input) {
  if (typeof input.path !== 'string' || !input.path) {
    throw new ToolError('bad_input', 'binary read-back needs a path');
  }
  const { absPath, relPath } = resolveInGrant(grant, input.path);
  const st = fs.statSync(absPath);
  if (!st.isFile()) throw new ToolError('not_a_file', `${relPath} is not a file`);
  assertHardlinkReadable(grant, relPath, st);
  if (st.size > MAX_BINARY_READ_BYTES) {
    throw new ToolError('too_large', `${relPath} is ${st.size} bytes; binary read-back cap is ${MAX_BINARY_READ_BYTES}`);
  }
  return { absPath, relPath, st };
}

export async function fileReadBinaryOpen(grant, rawInput, ctx) {
  const input = stripApprovalFields(rawInput);
  const { absPath, relPath, st } = statBinaryTarget(grant, input);
  const bytes = fs.readFileSync(absPath);
  const sha256 = sha256Hex(bytes);
  const hl = hardlinkMeta(st);
  const approval = await requestApproval(ctx.configDir, {
    // Hardlinked binary: local acknowledgement only, like writes.
    remoteApprovalToken: hl.hardlink ? null : (ctx.remoteApprovalToken ?? null),
    remoteApprovalQueue: hl.hardlink ? null : (ctx.remoteApprovalQueue ?? null),
    kind: 'file_read_binary',
    grant,
    summary: `Read back ${relPath} from ${grant.name} (binary, ${st.size} bytes)`,
    detail: {
      path: relPath, name: path.basename(relPath), binary: true,
      totalBytes: st.size, sha256, hardlink: hl.hardlink,
      ...(hl.hardlink
        ? { nlink: hl.nlink, warning: HARDLINK_WARNING, requiresLocalAcknowledgement: true }
        : {}),
      note: 'Approving lets Concord download this exact file (hash-bound) in chunks for the next hour. Nothing is written.',
    },
    args: {
      op: 'read-binary-open', path: relPath, totalBytes: st.size, sha256,
      ...(hl.hardlink ? { hardlink: true, nlink: hl.nlink } : {}),
    },
    timeoutMs: ctx.approvalTimeoutMs ?? DEFAULT_APPROVAL_TIMEOUT_MS,
    onPending: ctx.onApprovalPending,
  });
  if (isPaused(ctx.configDir)) throw new ToolError('paused', 'Concord Local is paused on this device');
  // Conflict-stop: bytes approved are bytes readable.
  const nowBytes = fs.readFileSync(absPath);
  if (sha256Hex(nowBytes) !== sha256) {
    throw new ToolError('conflict', `${relPath} changed while approval was pending; nothing was read`);
  }
  const readToken = crypto.randomBytes(24).toString('base64url');
  const sessions = pruneBinaryReadSessions(loadBinaryReadSessions(ctx.configDir));
  sessions[sha256Hex(readToken)] = {
    workspaceId: grant.id, path: relPath, sha256, totalBytes: st.size,
    expiresAt: Date.now() + BINARY_READ_TOKEN_TTL_MS,
  };
  saveBinaryReadSessions(ctx.configDir, sessions);
  return {
    ok: true, op: 'read-binary-open', path: relPath,
    totalBytes: st.size, sha256,
    chunkBytes: MAX_BINARY_READ_CHUNK_BYTES,
    chunkCount: Math.max(1, Math.ceil(st.size / MAX_BINARY_READ_CHUNK_BYTES)),
    readToken, expiresAt: new Date(Date.now() + BINARY_READ_TOKEN_TTL_MS).toISOString(),
    hardlink: hl.hardlink,
    ...(hl.hardlink ? { nlink: hl.nlink, warnings: [HARDLINK_WARNING] } : {}),
    approvalVia: approval.via, approvalId: approval.approvalId,
  };
}

export function fileReadBinaryChunk(grant, rawInput, ctx) {
  const input = stripApprovalFields(rawInput);
  const { absPath, relPath, st } = statBinaryTarget(grant, input);
  if (typeof input.readToken !== 'string' || !input.readToken) {
    throw new ToolError('binary_read_not_approved', 'binary read-back needs a readToken from an approved read-binary-open; nothing was read');
  }
  const sessions = pruneBinaryReadSessions(loadBinaryReadSessions(ctx.configDir));
  const session = sessions[sha256Hex(input.readToken)];
  if (!session || session.workspaceId !== grant.id || session.path !== relPath) {
    throw new ToolError('binary_read_not_approved', 'read token is unknown, expired, or bound to a different workspace/file; re-open with approval');
  }
  const offset = input.offset ?? 0;
  const length = input.length ?? MAX_BINARY_READ_CHUNK_BYTES;
  if (!Number.isInteger(offset) || offset < 0 || offset > st.size) {
    throw new ToolError('bad_input', `offset must be an integer in [0, ${st.size}]`);
  }
  if (!Number.isInteger(length) || length < 1 || length > MAX_BINARY_READ_CHUNK_BYTES) {
    throw new ToolError('bad_input', `length must be 1-${MAX_BINARY_READ_CHUNK_BYTES} bytes per chunk`);
  }
  const bytes = fs.readFileSync(absPath);
  const sha256 = sha256Hex(bytes);
  if (sha256 !== session.sha256 || bytes.length !== session.totalBytes) {
    throw new ToolError('conflict', `${relPath} changed since the approved open; this read session is dead — re-open with approval`);
  }
  const chunk = bytes.subarray(offset, Math.min(bytes.length, offset + length));
  const nextOffset = offset + chunk.length;
  return {
    ok: true, op: 'read-binary-chunk', path: relPath,
    offset, length: chunk.length, nextOffset,
    complete: nextOffset >= bytes.length,
    totalBytes: bytes.length, sha256,
    chunkSha256: sha256Hex(chunk),
    dataBase64: chunk.toString('base64'),
  };
}

// --- file_write: chunked binary ----------------------------------------------
//
// Binary content arrives as base64 chunks (propose-binary-chunk) staged
// under the config dir — never in the workspace — bound to one
// grant+path+sha256. write-binary assembles and verifies the whole
// hash BEFORE approval, then applies under the same rules as a text
// write: read+write mode, approval (manifest summary name/size/hash,
// no fabricated diff), snapshot, conflict-stop, atomic rename,
// verify-after. Executable extensions are refused outright; the
// never-list/containment/hardlink rules are the text-write ones.

export const MAX_BINARY_BYTES = 32 * 1024 * 1024;
export const MAX_BINARY_CHUNK_BYTES = 512 * 1024;
export const MAX_BINARY_CHUNKS = 128;
export const BINARY_TRANSFER_TTL_MS = 24 * 60 * 60 * 1000;

const EXECUTABLE_EXTENSIONS = new Set([
  '.exe', '.dll', '.so', '.dylib', '.sh', '.bat', '.cmd', '.ps1',
  '.msi', '.com', '.scr',
]);

function assertNotExecutable(relPath) {
  // Windows strips trailing dots/spaces and `name:stream` is an ADS of
  // `name`; check the extension of the name the OS would resolve.
  const base = path.basename(relPath).split(':')[0].trim().replace(/[. ]+$/, '');
  const ext = path.extname(base).toLowerCase();
  if (EXECUTABLE_EXTENSIONS.has(ext)) {
    throw new ToolError('executable_refused', `${relPath}: executable extension ${ext} is refused for binary writes`);
  }
}

function validateSha256(value, field) {
  if (typeof value !== 'string' || !/^[0-9a-fA-F]{64}$/.test(value)) {
    throw new ToolError('bad_input', `${field} must be a sha256 hex string`);
  }
  return value.toLowerCase();
}

function validateTransferShape(input) {
  if (typeof input.path !== 'string' || !input.path) {
    throw new ToolError('bad_input', 'binary write needs a path');
  }
  if (typeof input.transferId !== 'string'
    || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(input.transferId)) {
    throw new ToolError('bad_input', 'transferId must be 1-128 chars of [A-Za-z0-9_-]');
  }
  if (!Number.isInteger(input.totalBytes) || input.totalBytes < 0) {
    throw new ToolError('bad_input', 'totalBytes must be a non-negative integer');
  }
  if (input.totalBytes > MAX_BINARY_BYTES) {
    throw new ToolError('too_large', `totalBytes ${input.totalBytes} exceeds cap ${MAX_BINARY_BYTES}`);
  }
  return { sha256: validateSha256(input.sha256, 'sha256') };
}

function transfersDir(configDir) {
  return path.join(configDir, 'transfers');
}

function transferDir(configDir, transferId) {
  return path.join(transfersDir(configDir), transferId);
}

/** Best-effort expiry sweep: staged transfers past their TTL are removed. */
function cleanupExpiredTransfers(configDir) {
  let names;
  try { names = fs.readdirSync(transfersDir(configDir)); } catch { return; }
  const now = Date.now();
  for (const name of names) {
    try {
      const dir = path.join(transfersDir(configDir), name);
      const manifest = readJson(path.join(dir, 'manifest.json'), null);
      const expiresAt = manifest ? Date.parse(manifest.expiresAt) : NaN;
      const stale = Number.isNaN(expiresAt)
        ? now - fs.statSync(dir).mtimeMs > BINARY_TRANSFER_TTL_MS
        : expiresAt <= now;
      if (stale) fs.rmSync(dir, { recursive: true, force: true });
    } catch { /* best effort */ }
  }
}

function readTransferManifest(configDir, transferId) {
  return readJson(path.join(transferDir(configDir, transferId), 'manifest.json'), null);
}

function assertTransferBinding(manifest, { grant, relPath, sha256, totalBytes, chunkCount }) {
  const mismatch = (what) => {
    throw new ToolError('transfer_mismatch', `transfer ${manifest.transferId} is bound to a different ${what}; refusing`);
  };
  if (manifest.workspaceId !== grant.id) mismatch('workspace');
  if (manifest.path !== relPath) mismatch('path');
  if (manifest.sha256 !== sha256) mismatch('sha256');
  if (manifest.totalBytes !== totalBytes) mismatch('totalBytes');
  if (chunkCount !== undefined && manifest.chunkCount !== chunkCount) mismatch('chunkCount');
}

/**
 * Assemble staged chunks in order, verifying each chunk hash and the
 * whole-file hash. Throws transfer_incomplete / hash_mismatch; on
 * success returns the exact bytes the approver will be asked about.
 */
function assembleTransfer(configDir, manifest) {
  const dir = transferDir(configDir, manifest.transferId);
  const parts = [];
  let assembled = 0;
  for (let i = 0; i < manifest.chunkCount; i += 1) {
    const meta = manifest.chunks?.[String(i)];
    if (!meta) {
      throw new ToolError('transfer_incomplete', `transfer ${manifest.transferId} is missing chunk ${i} of ${manifest.chunkCount}; nothing written`);
    }
    let bytes;
    try {
      bytes = fs.readFileSync(path.join(dir, `chunk-${String(i).padStart(4, '0')}.bin`));
    } catch {
      throw new ToolError('transfer_incomplete', `transfer ${manifest.transferId} chunk ${i} is missing from staging; nothing written`);
    }
    if (bytes.length !== meta.bytes || sha256Hex(bytes) !== meta.sha256) {
      throw new ToolError('hash_mismatch', `transfer ${manifest.transferId} chunk ${i} does not match its staged hash; nothing written`);
    }
    parts.push(bytes);
    assembled += bytes.length;
  }
  const whole = Buffer.concat(parts, assembled);
  if (whole.length !== manifest.totalBytes || sha256Hex(whole) !== manifest.sha256) {
    throw new ToolError('hash_mismatch', `transfer ${manifest.transferId} assembled content does not match sha256 ${manifest.sha256}; nothing written`);
  }
  return whole;
}

function decodeChunkBase64(value) {
  if (typeof value !== 'string') throw new ToolError('bad_input', 'dataBase64 must be a string');
  // Strict canonical base64: Buffer.from alone silently ignores junk.
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    throw new ToolError('bad_input', 'dataBase64 is not strict base64');
  }
  const bytes = Buffer.from(value, 'base64');
  if (bytes.toString('base64') !== value) {
    throw new ToolError('bad_input', 'dataBase64 is not canonical base64');
  }
  return bytes;
}

export function fileWriteProposeBinaryChunk(grant, rawInput, ctx) {
  const input = stripApprovalFields(rawInput);
  if (grant.mode === 'read') {
    throw new ToolError('mode_read_only', `workspace "${grant.name}" is read-only; proposals need read+propose or read+write`);
  }
  const { sha256 } = validateTransferShape(input);
  if (!Number.isInteger(input.chunkCount) || input.chunkCount < 1
    || input.chunkCount > MAX_BINARY_CHUNKS) {
    throw new ToolError('bad_input', `chunkCount must be 1-${MAX_BINARY_CHUNKS}`);
  }
  if (!Number.isInteger(input.chunkIndex) || input.chunkIndex < 0
    || input.chunkIndex >= input.chunkCount) {
    throw new ToolError('bad_input', 'chunkIndex must be within chunkCount');
  }
  if (input.totalBytes > input.chunkCount * MAX_BINARY_CHUNK_BYTES) {
    throw new ToolError('bad_input', `chunkCount ${input.chunkCount} cannot carry totalBytes ${input.totalBytes} at ${MAX_BINARY_CHUNK_BYTES} bytes per chunk`);
  }
  const chunkSha256 = validateSha256(input.chunkSha256, 'chunkSha256');
  const { relPath } = resolveInGrant(grant, input.path, { mustExist: false });
  assertNotExecutable(relPath);
  const bytes = decodeChunkBase64(input.dataBase64);
  if (bytes.length > MAX_BINARY_CHUNK_BYTES) {
    throw new ToolError('too_large', `chunk decodes to ${bytes.length} bytes (cap ${MAX_BINARY_CHUNK_BYTES})`);
  }
  if (bytes.length > input.totalBytes) {
    throw new ToolError('bad_input', 'chunk is larger than totalBytes');
  }
  if (sha256Hex(bytes) !== chunkSha256) {
    throw new ToolError('chunk_hash_mismatch', `chunk ${input.chunkIndex} does not match chunkSha256; not staged`);
  }

  ensureConfigDir(ctx.configDir);
  cleanupExpiredTransfers(ctx.configDir);
  const dir = transferDir(ctx.configDir, input.transferId);
  let manifest = readTransferManifest(ctx.configDir, input.transferId);
  if (manifest) {
    assertTransferBinding(manifest, {
      grant, relPath, sha256, totalBytes: input.totalBytes, chunkCount: input.chunkCount,
    });
  } else {
    manifest = {
      transferId: input.transferId,
      workspaceId: grant.id,
      path: relPath,
      totalBytes: input.totalBytes,
      sha256,
      chunkCount: input.chunkCount,
      chunks: {},
      createdAt: new Date().toISOString(),
    };
  }
  const existing = manifest.chunks[String(input.chunkIndex)];
  if (existing && existing.sha256 !== chunkSha256) {
    throw new ToolError('chunk_conflict', `chunk ${input.chunkIndex} of transfer ${input.transferId} was already staged with a different hash; refusing`);
  }
  if (!existing) {
    const stagedBytes = Object.values(manifest.chunks).reduce((sum, c) => sum + c.bytes, 0);
    if (stagedBytes + bytes.length > input.totalBytes) {
      throw new ToolError('bad_input', 'staged chunks exceed totalBytes');
    }
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const chunkFile = path.join(dir, `chunk-${String(input.chunkIndex).padStart(4, '0')}.bin`);
    const tmp = `${chunkFile}.tmp-${crypto.randomBytes(6).toString('hex')}`;
    try {
      fs.writeFileSync(tmp, bytes, { mode: 0o600, flag: 'wx' });
      fs.renameSync(tmp, chunkFile);
    } catch (err) {
      try { fs.unlinkSync(tmp); } catch { /* absent */ }
      throw new ToolError('write_failed', `staging chunk failed: ${err.message}`);
    }
    manifest.chunks[String(input.chunkIndex)] = { sha256: chunkSha256, bytes: bytes.length };
  }
  manifest.updatedAt = new Date().toISOString();
  manifest.expiresAt = new Date(Date.now() + BINARY_TRANSFER_TTL_MS).toISOString();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeJsonAtomic(path.join(dir, 'manifest.json'), manifest);

  const receivedChunks = Object.keys(manifest.chunks).length;
  const complete = receivedChunks >= manifest.chunkCount;
  if (complete) {
    // A "complete" manifest means the assembled bytes verify against
    // the declared whole-file hash, not merely that chunks arrived.
    assembleTransfer(ctx.configDir, manifest);
  }
  return {
    ok: true,
    op: 'propose-binary-chunk',
    path: relPath,
    transferId: input.transferId,
    chunkIndex: input.chunkIndex,
    receivedChunks,
    chunkCount: manifest.chunkCount,
    complete,
    applied: false,
    totalBytes: manifest.totalBytes,
    sha256: manifest.sha256,
    expiresAt: manifest.expiresAt,
  };
}

export async function fileWriteBinaryApply(grant, rawInput, ctx) {
  const input = stripApprovalFields(rawInput);
  if (grant.mode !== 'read+write') {
    throw new ToolError('mode_no_write', `workspace "${grant.name}" is ${grant.mode}; applying writes needs read+write (propose is available)`);
  }
  const { sha256 } = validateTransferShape(input);
  const { absPath, relPath } = resolveInGrant(grant, input.path, { mustExist: false });
  assertNotExecutable(relPath);

  ensureConfigDir(ctx.configDir);
  cleanupExpiredTransfers(ctx.configDir);
  const manifest = readTransferManifest(ctx.configDir, input.transferId);
  let content;
  if (!manifest && input.totalBytes === 0) {
    // Zero-byte transfer stages no chunks; the empty hash is the whole
    // verification, and approval still gates the apply below.
    if (sha256 !== sha256Hex(Buffer.alloc(0))) {
      throw new ToolError('hash_mismatch', 'totalBytes 0 does not match the declared sha256; nothing written');
    }
    content = Buffer.alloc(0);
  } else {
    if (!manifest) {
      throw new ToolError('transfer_incomplete', `no staged transfer ${input.transferId} (never staged or expired); nothing written`);
    }
    assertTransferBinding(manifest, { grant, relPath, sha256, totalBytes: input.totalBytes });
    // Assemble + verify BEFORE approval: the approver approves verified
    // bytes, and incomplete/hash-mismatched transfers never reach them.
    content = assembleTransfer(ctx.configDir, manifest);
  }

  let before = null;
  let beforeHash = null;
  let existingMode = null;
  let nlink = 1;
  if (fs.existsSync(absPath)) {
    const st = fs.statSync(absPath);
    if (!st.isFile()) throw new ToolError('not_a_file', `${relPath} is not a file`);
    // Same hardlink rule as text write: strict refuses before approval
    // (the current content is read for hash + snapshot).
    assertHardlinkReadable(grant, relPath, st);
    if (st.size > MAX_BINARY_BYTES) {
      throw new ToolError('too_large', `${relPath} is ${st.size} bytes; refusing to snapshot/replace a file over the ${MAX_BINARY_BYTES}-byte binary cap`);
    }
    before = fs.readFileSync(absPath);
    beforeHash = sha256Hex(before);
    existingMode = st.mode;
    nlink = st.nlink;
  }
  if (input.baseHash !== undefined && input.baseHash !== beforeHash) {
    throw new ToolError('conflict', `${relPath} changed since it was read (baseHash mismatch); re-read and re-propose`);
  }
  const created = before === null;
  const hardlink = nlink > 1;

  const approval = await requestApproval(ctx.configDir, {
    remoteApprovalToken: hardlink ? null : (ctx.remoteApprovalToken ?? null),
    remoteApprovalQueue: hardlink ? null : (ctx.remoteApprovalQueue ?? null),
    kind: 'file_write',
    grant,
    summary: `${created ? 'Create' : 'Write'} ${relPath} in ${grant.name} (binary, ${input.totalBytes} bytes)`
      + (hardlink ? ' (HARDLINKED file — read the warning)' : ''),
    // Manifest summary only — binary content has no honest diff.
    detail: {
      path: relPath,
      name: path.basename(relPath),
      created,
      binary: true,
      totalBytes: input.totalBytes,
      sha256,
      beforeHash,
      afterHash: sha256,
      transferId: input.transferId,
      hardlink,
      ...(hardlink
        ? {
          nlink,
          warning: `${HARDLINK_WARNING}. Approving acknowledges this: the write replaces the name inside the workspace (atomic rename), it does not write through to the outside name.`,
          requiresLocalAcknowledgement: true,
        }
        : {}),
    },
    args: {
      op: 'write-binary', path: relPath, beforeHash, afterHash: sha256,
      totalBytes: input.totalBytes, transferId: input.transferId,
      ...(hardlink ? { hardlink: true, nlink } : {}),
    },
    timeoutMs: ctx.approvalTimeoutMs ?? DEFAULT_APPROVAL_TIMEOUT_MS,
    onPending: ctx.onApprovalPending,
  });
  if (isPaused(ctx.configDir)) throw new ToolError('paused', 'Concord Local is paused on this device');
  // Conflict-stop: the target must not have moved while approval waited.
  const nowHash = fs.existsSync(absPath) ? sha256Hex(fs.readFileSync(absPath)) : null;
  if (nowHash !== beforeHash) {
    throw new ToolError('conflict', `${relPath} changed while approval was pending; nothing written`);
  }
  const nowNlink = fs.existsSync(absPath) ? fs.statSync(absPath).nlink : 1;
  if (nowNlink !== nlink) {
    throw new ToolError(
      'hardlink_unacknowledged',
      `${relPath} link count changed while approval was pending (nlink ${nlink} -> ${nowNlink}); nothing written — re-propose so the hardlink state is approved explicitly`,
    );
  }
  const snapshotId = snapshotBefore(ctx.configDir, grant, { relPath, created, before, beforeHash });
  const tmp = path.join(path.dirname(absPath), `.concord-local-tmp-${crypto.randomBytes(6).toString('hex')}`);
  try {
    fs.writeFileSync(tmp, content, { mode: existingMode ? existingMode & 0o777 : 0o644, flag: 'wx' });
    fs.renameSync(tmp, absPath);
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch { /* absent */ }
    throw new ToolError('write_failed', `write failed: ${err.message}`);
  }
  const writtenHash = sha256Hex(fs.readFileSync(absPath));
  if (writtenHash !== sha256) {
    rollbackSnapshot(ctx.configDir, [grant], snapshotId);
    throw new ToolError('verify_failed', 'written content did not verify; rolled back from snapshot');
  }
  try { fs.rmSync(transferDir(ctx.configDir, input.transferId), { recursive: true, force: true }); } catch { /* expiry sweep will get it */ }
  return {
    ok: true,
    op: 'write-binary',
    path: relPath,
    created,
    complete: true,
    applied: true,
    transferId: input.transferId,
    totalBytes: input.totalBytes,
    bytes: input.totalBytes,
    sha256,
    beforeHash,
    afterHash: sha256,
    snapshotId,
    hardlink,
    ...(hardlink ? { nlink, warnings: [HARDLINK_WARNING] } : {}),
    approvalVia: approval.via,
    approvalId: approval.approvalId,
  };
}

export async function fileWrite(grant, rawInput, ctx) {
  const input = stripApprovalFields(rawInput);
  if (input.op === 'propose') return fileWritePropose(grant, input);
  if (input.op === 'write') return fileWriteApply(grant, input, ctx);
  if (input.op === 'propose-patch') return fileWriteProposePatch(grant, input);
  if (input.op === 'apply-patch') return fileWriteApplyPatch(grant, input, ctx);
  if (input.op === 'propose-binary-chunk') return fileWriteProposeBinaryChunk(grant, input, ctx);
  if (input.op === 'write-binary') return fileWriteBinaryApply(grant, input, ctx);
  throw new ToolError('bad_input', 'file_write op must be propose|write|propose-patch|apply-patch|propose-binary-chunk|write-binary');
}

// --- code_execute ------------------------------------------------------------

/** Which allowlist class a command falls in (git reads ride the exec class). */
export function classifyExec(command) {
  if (command[0] === 'git') return 'git-read';
  if (command[0] === 'npm') return 'test';
  if (command[0] === 'node') return 'node';
  return 'exec';
}

function checkAllowlist(grant, command) {
  const allowlist = grant.execAllowlist ?? [];
  const allowed = allowlist.some((prefix) =>
    Array.isArray(prefix) && prefix.length > 0 && prefix.length <= command.length
    && prefix.every((part, i) => command[i] === part));
  if (!allowed) {
    throw new ToolError('exec_not_allowed', `command not in workspace allowlist: ${command.join(' ')}`);
  }
  const refuse = (why) => { throw new ToolError('exec_not_allowed', why); };
  // Escape hatches that stay refused even inside an allowed prefix.
  if (command[0] === 'git') {
    // --no-index reads arbitrary paths; --output writes arbitrary files;
    // --ext-diff/--textconv run config-named external programs;
    // --open-files-in-pager/-O runs a pager; -c/-C/--git-dir/--work-tree
    // repoint the repo. Pathspecs may not leave the grant or name a
    // never-listed file, and pathspec magic (:(...)) is refused outright.
    const badFlags = ['-c', '-C', '-O', '--ext-diff', '--textconv', '--no-index', '--paginate'];
    const bad = command.slice(1).find((a) =>
      badFlags.includes(a)
      || a.startsWith('--exec-path') || a.startsWith('--git-dir')
      || a.startsWith('--work-tree') || a.startsWith('--output')
      || a.startsWith('--open-files-in-pager') || a.startsWith(':('));
    if (bad) refuse(`git flag refused: ${bad}`);
    for (const a of command.slice(2)) {
      if (a.startsWith('-')) continue;
      if (path.isAbsolute(a) || a.split(/[\\/]/).includes('..')) {
        refuse(`git pathspec outside workspace refused: ${a}`);
      }
      if (isNeverPath(a)) refuse('git pathspec names a never-listed path');
    }
  }
  if (command[0] === 'node') {
    // The script must be the FIRST argument and live in the workspace
    // (checked by caller). Any node flag before it is refused:
    // --env-file reads .env, --require/--import/-r load outside code,
    // --inspect opens a debugger port, -e/--eval is inline code.
    const first = command[1];
    if (!first || first.startsWith('-')) {
      refuse(`node flag refused (run a script file in the workspace): ${first ?? '(no script)'}`);
    }
  }
  if (command[0] === 'npm') {
    // --prefix/-C/--workspace/-w/-g repoint npm at another package tree.
    const bad = command.slice(1).find((a) =>
      ['-C', '-w', '-g', '--global'].includes(a)
      || a.startsWith('--prefix') || a.startsWith('--workspace'));
    if (bad) refuse(`npm flag refused: ${bad}`);
  }
}

function scrubbedEnv(grant) {
  // No tokens, no cloud creds, nothing inherited beyond what tools need to run.
  // PATH is sanitized: relative/empty entries and entries inside the grant
  // root are dropped, so a fake `git`/`node` shim planted in the workspace
  // can never shadow the real program the user approved.
  const rawPath = process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin';
  const safePath = rawPath.split(path.delimiter).filter((entry) => {
    if (!entry || !path.isAbsolute(entry)) return false;
    const resolved = path.normalize(entry);
    return !(grant?.root && (resolved === grant.root
      || resolved.startsWith(grant.root + path.sep)));
  }).join(path.delimiter) || '/usr/local/bin:/usr/bin:/bin';
  const env = {
    PATH: safePath,
    HOME: os.homedir(),
    LANG: process.env.LANG ?? 'en_US.UTF-8',
    TERM: 'dumb',
    NO_COLOR: '1',
    CI: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_NOSYSTEM: '1',
    // User gitconfig can name external diff/pager/fsmonitor programs;
    // an approved `git status` must not execute config-named code.
    GIT_CONFIG_GLOBAL: os.platform() === 'win32' ? 'NUL' : '/dev/null',
    GIT_PAGER: 'cat',
    PAGER: 'cat',
  };
  if (process.env.LC_ALL) env.LC_ALL = process.env.LC_ALL;
  return env;
}

export async function codeExecute(grant, rawInput, ctx) {
  const input = stripApprovalFields(rawInput);
  if (!grant.exec) {
    throw new ToolError('exec_not_enabled', `workspace "${grant.name}" does not have exec enabled`);
  }
  const command = input.command;
  if (!Array.isArray(command) || command.length === 0 || command.length > 64
    || command.some((a) => typeof a !== 'string' || a.length === 0 || a.includes('\0'))) {
    throw new ToolError('bad_input', 'code_execute needs command as a non-empty argv array of strings');
  }
  if (command[0].includes('/') || command[0].includes('\\')) {
    throw new ToolError('exec_not_allowed', 'command program must be a bare name from the allowlist, not a path');
  }
  checkAllowlist(grant, command);
  const cwd = resolveInGrant(grant, input.cwd ?? '.');
  if (!fs.statSync(cwd.absPath).isDirectory()) throw new ToolError('not_a_directory', 'cwd is not a directory');
  // `node <script>`: the script (first arg, flags already refused) must
  // live inside the workspace.
  if (command[0] === 'node') {
    const script = command[1];
    resolveInGrant(grant, path.isAbsolute(script) ? script : path.join(cwd.relPath === '.' ? '' : cwd.relPath, script));
  }
  const timeoutMs = Math.min(
    Math.max(100, Number(input.timeoutMs) || DEFAULT_EXEC_TIMEOUT_MS),
    MAX_EXEC_TIMEOUT_MS,
  );
  // Sandbox plan is computed (and preflighted) BEFORE approval: the
  // approver sees exactly what will wrap the command, the plan is
  // bound into the approval args, and a present-but-broken wrapper
  // refuses here instead of downgrading after approval. Wrapper
  // lookup uses the scrubbed PATH, so a shim in the grant root can
  // never pose as prlimit/firejail/sandbox-exec.
  const env = scrubbedEnv(grant);
  const plan = planSandbox({
    command, grant, timeoutMs,
    pathEnv: env.PATH,
    ...(ctx.sandboxLookup ? { lookup: ctx.sandboxLookup } : {}),
    ...(ctx.sandboxPlatform ? { platform: ctx.sandboxPlatform } : {}),
  });
  const preflight = preflightSandbox(plan, {
    ...(ctx.sandboxPreflightRunner ? { runner: ctx.sandboxPreflightRunner } : {}),
  });
  if (!preflight.ok) {
    throw new ToolError(
      'sandbox_unavailable',
      `${preflight.reason}; refusing to run unsandboxed — fix the wrapper or opt this workspace out explicitly (grant add --no-sandbox)`,
    );
  }
  const approval = await requestApproval(ctx.configDir, {
    remoteApprovalToken: ctx.remoteApprovalToken ?? null,
    remoteApprovalQueue: ctx.remoteApprovalQueue ?? null,
    kind: 'code_execute',
    grant,
    summary: `Run ${command.join(' ')} in ${grant.name}`,
    detail: {
      command, cwd: cwd.relPath, timeoutMs, execClass: classifyExec(command),
      sandbox: plan.sandbox,
      ...(plan.sandbox.applied
        ? {}
        : { warning: `NOT sandboxed (${plan.sandbox.reason}): this command runs with your full OS access if approved` }),
    },
    // Pinned args shape (phone tokens minted against it). The sandbox
    // plan is in detail for the approver and is the exact plan object
    // executed after approval, so it cannot be swapped mid-wait.
    args: { command, cwd: cwd.relPath, timeoutMs },
    timeoutMs: ctx.approvalTimeoutMs ?? DEFAULT_APPROVAL_TIMEOUT_MS,
    onPending: ctx.onApprovalPending,
  });
  if (isPaused(ctx.configDir)) throw new ToolError('paused', 'Concord Local is paused on this device');
  const ran = await runCommand(command, cwd, timeoutMs, grant, plan, env);
  return { ...ran, approvalVia: approval.via, approvalId: approval.approvalId };
}

function runCommand(command, cwd, timeoutMs, grant, plan, env) {
  return new Promise((resolve) => {
    const started = Date.now();
    const argv = plan?.argv ?? command;
    // detached on POSIX: own process group, so the timeout kill takes
    // the whole tree (npm workers, wrapper children), not just the
    // wrapper process.
    const child = spawn(argv[0], argv.slice(1), {
      cwd: cwd.absPath, env: env ?? scrubbedEnv(grant), shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
    });
    const killTree = (signal) => {
      try {
        if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, signal);
        else child.kill(signal);
      } catch {
        try { child.kill(signal); } catch { /* exited */ }
      }
    };
    let stdout = Buffer.alloc(0);
    let stderr = Buffer.alloc(0);
    let truncated = false;
    let timedOut = false;
    const collect = (current, chunk) => {
      if (current.length >= MAX_OUTPUT_BYTES) { truncated = true; return current; }
      const next = Buffer.concat([current, chunk]);
      if (next.length > MAX_OUTPUT_BYTES) { truncated = true; return next.subarray(0, MAX_OUTPUT_BYTES); }
      return next;
    };
    child.stdout.on('data', (c) => { stdout = collect(stdout, c); });
    child.stderr.on('data', (c) => { stderr = collect(stderr, c); });
    const killTimer = setTimeout(() => {
      timedOut = true;
      killTree('SIGTERM');
      setTimeout(() => killTree('SIGKILL'), 1000).unref();
    }, timeoutMs);
    child.on('error', (err) => {
      clearTimeout(killTimer);
      resolve({
        ok: false, op: 'exec', command, cwd: cwd.relPath, execClass: classifyExec(command),
        exitCode: null, signal: null, timedOut, truncated,
        stdout: stdout.toString('utf8'), stderr: `${stderr.toString('utf8')}${err.message}`,
        durationMs: Date.now() - started, errorCode: 'spawn_failed',
        // Spawn failed: the wrapper never ran the command, so no
        // sandbox was applied — never claim otherwise.
        sandbox: plan?.sandbox?.applied
          ? { kind: plan.sandbox.kind, applied: false, reason: 'spawn_failed' }
          : (plan?.sandbox ?? { kind: 'none', applied: false, reason: 'no_sandbox_tool_available' }),
      });
    });
    child.on('close', (exitCode, signal) => {
      clearTimeout(killTimer);
      resolve({
        ok: exitCode === 0 && !timedOut, op: 'exec', command, cwd: cwd.relPath,
        execClass: classifyExec(command), exitCode, signal, timedOut, truncated,
        stdout: stdout.toString('utf8'), stderr: stderr.toString('utf8'),
        durationMs: Date.now() - started,
        sandbox: plan?.sandbox ?? { kind: 'none', applied: false, reason: 'no_sandbox_tool_available' },
        ...(timedOut ? { errorCode: 'exec_timeout' } : exitCode !== 0 ? { errorCode: 'exec_nonzero' } : {}),
      });
    });
  });
}

// --- local.challenge ---------------------------------------------------------

/**
 * Root spot-check (server challenge): prove which folder this grant
 * actually points at, without leaking the path. Result is exactly
 * {ok, workspaceId, rootHash: sha256(realpath(root)), nonce} plus,
 * when the daemon supplies its signer, the device-signed receipt
 * whose signed body binds rootHash + nonce + workspaceId + argsHash
 * (the nonce is inside argsHash too). A lying daemon can still sign a
 * false statement — this makes the claim attributable and checkable
 * against the institution root policy, it does not make it true.
 */
export function localChallenge(grant, rawInput, ctx = {}) {
  const input = stripApprovalFields(rawInput);
  const nonce = input.nonce;
  if (typeof nonce !== 'string' || nonce.length === 0 || nonce.length > 512
    || /[\u0000-\u001f\u007f]/.test(nonce)) {
    throw new ToolError('bad_input', 'local.challenge needs a nonce string of 1-512 characters');
  }
  if (!input.workspaceId) {
    throw new ToolError('bad_input', 'local.challenge needs workspaceId');
  }
  let realRoot;
  try {
    realRoot = fs.realpathSync(grant.root);
  } catch {
    throw new ToolError('no_grant', 'workspace root is no longer available on this device');
  }
  const result = {
    ok: true,
    workspaceId: grant.id,
    rootHash: sha256Hex(realRoot),
    nonce,
  };
  if (ctx.signer) {
    result.receipt = createReceipt({
      deviceId: ctx.deviceId ?? null,
      callId: ctx.callId ?? null,
      tool: 'local.challenge',
      input: { nonce, workspaceId: grant.id },
      workspaceId: grant.id,
      result,
      signer: ctx.signer,
      publicKeyB64: ctx.publicKeyB64 ?? null,
    });
  }
  return result;
}

// --- dispatch ----------------------------------------------------------------

/**
 * Execute one pinned-protocol tool call. Returns a result object; refusals
 * are {ok:false, errorCode, message}, never thrown past this boundary.
 */
const MODE_RANK = { read: 0, 'read+propose': 1, 'read+write': 2 };

/**
 * Institution policy, enforced ON DEVICE from the policy pinned at
 * pairing/heartbeat — not only server-side. A call queued before the
 * policy tightened, or a local CLI approval while the server is
 * unreachable, must not widen past the caps. Policy only ever
 * restricts; local grant mode/exec still gate underneath it.
 */
export function assertPolicyAllows(policy, grant, tool, input) {
  if (!policy || typeof policy !== 'object') return;
  const refuse = (why) => { throw new ToolError('policy_forbidden', `institution policy forbids this: ${why}`); };
  const roots = policy.workspaceRoots;
  if (roots && Array.isArray(roots.roots) && roots.roots.length > 0
    && (roots.mode === 'allowlist' || roots.mode === 'denylist')) {
    const norm = (p) => {
      const s = String(p).replace(/\\/g, '/').replace(/\/+$/, '');
      return /^[A-Za-z]:/.test(s) ? s.toLowerCase() : s;
    };
    const root = norm(grant.root);
    const matches = roots.roots.some((entry) => {
      const e = norm(entry);
      return root === e || root.startsWith(`${e}/`);
    });
    if (roots.mode === 'allowlist' && !matches) refuse('workspace root is not on the institution allowlist');
    if (roots.mode === 'denylist' && matches) refuse('workspace root is on the institution denylist');
  }
  const cap = MODE_RANK[policy.maxGrantMode];
  if (tool === 'code_execute' && policy.execAllowed === false) {
    refuse('running commands is disabled on this instance');
  }
  if (tool === 'file_write' && cap !== undefined) {
    if ((input.op === 'write' || input.op === 'write-binary' || input.op === 'apply-patch') && cap < MODE_RANK['read+write']) {
      refuse(`grant mode is capped at ${policy.maxGrantMode}; writes cannot apply`);
    }
    if ((input.op === 'propose' || input.op === 'propose-binary-chunk' || input.op === 'propose-patch') && cap < MODE_RANK['read+propose']) {
      refuse(`grant mode is capped at ${policy.maxGrantMode}; proposals are disabled`);
    }
  }
  // data_analyze is read-class (aggregates only, no approval): a
  // maxGrantMode cap never restricts it below what read already allows.
}

export async function executeTool({
  configDir, grants, tool, input, approvalTimeoutMs, onApprovalPending,
  remoteApprovalToken = null, remoteApprovalQueue = null, policy = null,
  signer = null, publicKeyB64 = null, deviceId = null, callId = null,
  sandboxLookup = null, sandboxPlatform = null, sandboxPreflightRunner = null,
}) {
  const clean = stripApprovalFields(input);
  let grant = null;
  try {
    grant = resolveGrant(grants, clean.workspaceId);
    assertPolicyAllows(policy, grant, tool, clean);
    // remoteApprovalToken arrives only via the server call context (daemon),
    // never via tool input: approval-shaped input fields were stripped above.
    // signer likewise arrives only from the daemon's device key, never input.
    const ctx = {
      configDir, approvalTimeoutMs, onApprovalPending, remoteApprovalToken,
      remoteApprovalQueue, signer, publicKeyB64, deviceId, callId,
      sandboxLookup, sandboxPlatform, sandboxPreflightRunner,
    };
    let result;
    if (tool === 'file_read' && clean.op === 'read-binary-open') result = await fileReadBinaryOpen(grant, clean, ctx);
    else if (tool === 'file_read' && clean.op === 'read-binary-chunk') result = fileReadBinaryChunk(grant, clean, ctx);
    else if (tool === 'file_read') result = fileRead(grant, clean);
    else if (tool === 'data_analyze') result = dataAnalyze(grant, clean);
    else if (tool === 'file_write') result = await fileWrite(grant, clean, ctx);
    else if (tool === 'code_execute') result = await codeExecute(grant, clean, ctx);
    else if (tool === 'local.challenge') result = localChallenge(grant, clean, ctx);
    else throw new ToolError('unknown_tool', `unknown tool: ${tool}`);
    return { result: { ...result, workspaceId: grant.id }, grant };
  } catch (err) {
    const code = err instanceof ToolError ? err.code : 'internal_error';
    return {
      result: { ok: false, errorCode: code, message: err.message, ...(grant ? { workspaceId: grant.id } : {}) },
      grant,
    };
  }
}

export { ensureConfigDir };
