// Signed update manifest: verify-only, fail closed, no fake trust.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import {
  checkForUpdate, compareVersions, updateManifestSigningBytes, verifyArtifactSha256,
} from '../lib/update.mjs';
import { sha256Hex } from '../lib/receipts.mjs';
import { tempDir } from './helpers.mjs';

function signer() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const spki = publicKey.export({ format: 'der', type: 'spki' });
  return { privateKey, publicKeyB64: spki.subarray(spki.length - 32).toString('base64') };
}

function manifest(privateKey, overrides = {}) {
  const artifactBytes = Buffer.from('fake bundle bytes for hash shape only');
  const doc = {
    schema: 'concord-local-update/1',
    version: '0.3.0',
    releasedAt: '2026-12-21T00:00:00Z',
    artifacts: [{
      platform: 'linux',
      url: 'https://example.invalid/concord-local-0.3.0-linux.tar.gz',
      sha256: sha256Hex(artifactBytes),
      size: artifactBytes.length,
    }],
    ...overrides,
  };
  doc.signature = {
    alg: 'Ed25519', canon: 'sorted-json-v1',
    signature: crypto.sign(null, updateManifestSigningBytes(doc), privateKey).toString('base64'),
  };
  return { doc, artifactBytes };
}

test('signed newer manifest verifies and reports platform artifact', async () => {
  const s = signer();
  const { doc, artifactBytes } = manifest(s.privateKey);
  const result = await checkForUpdate({
    configDir: tempDir(), manifest: doc, publicKeyB64: s.publicKeyB64,
    currentVersion: '0.2.0', platform: 'linux',
  });
  assert.equal(result.verified, true);
  assert.equal(result.updateAvailable, true);
  assert.equal(result.latestVersion, '0.3.0');
  assert.equal(verifyArtifactSha256(artifactBytes, result.artifact), true);
  assert.equal(verifyArtifactSha256(Buffer.from('tampered'), result.artifact), false);
});

test('same/older version is not an update (no downgrade offer)', async () => {
  const s = signer();
  const { doc } = manifest(s.privateKey, { version: '0.2.0' });
  const result = await checkForUpdate({
    configDir: tempDir(), manifest: doc, publicKeyB64: s.publicKeyB64,
    currentVersion: '0.2.0', platform: 'linux',
  });
  assert.equal(result.updateAvailable, false);
  assert.equal(result.artifact, null);
  assert.equal(compareVersions('0.10.0', '0.9.9'), 1);
  assert.equal(compareVersions('1.0', '1.0.0'), 0);
});

test('tampered, unsigned, wrong-key, and unpinned manifests all refused', async () => {
  const s = signer();
  const { doc } = manifest(s.privateKey);
  const base = { configDir: tempDir(), currentVersion: '0.2.0', platform: 'linux' };

  const tampered = { ...doc, version: '9.9.9' };
  await assert.rejects(
    checkForUpdate({ ...base, manifest: tampered, publicKeyB64: s.publicKeyB64 }),
    /bad_signature/,
  );
  const unsigned = { ...doc };
  delete unsigned.signature;
  await assert.rejects(
    checkForUpdate({ ...base, manifest: unsigned, publicKeyB64: s.publicKeyB64 }),
    /unsigned_manifest/,
  );
  await assert.rejects(
    checkForUpdate({ ...base, manifest: doc, publicKeyB64: signer().publicKeyB64 }),
    /bad_signature/,
  );
  await assert.rejects(
    checkForUpdate({ ...base, manifest: doc, publicKeyB64: null }),
    /no update signing key pinned/,
  );
});

test('manifest fetch requires https (loopback excepted)', async () => {
  const s = signer();
  await assert.rejects(
    checkForUpdate({
      configDir: tempDir(), manifestUrl: 'http://example.invalid/update.json',
      publicKeyB64: s.publicKeyB64, fetchImpl: async () => { throw new Error('must not fetch'); },
    }),
    /https/,
  );
  const { doc } = manifest(s.privateKey);
  const result = await checkForUpdate({
    configDir: tempDir(), manifestUrl: 'http://127.0.0.1:9/update.json',
    publicKeyB64: s.publicKeyB64, currentVersion: '0.2.0', platform: 'linux',
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => doc }),
  });
  assert.equal(result.updateAvailable, true);
});
