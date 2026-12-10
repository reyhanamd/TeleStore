import { describe, expect, it } from 'vitest';
import { TELESTORE_PROTOCOL, loadConfig } from '@telestore/shared';
import {
  computePayloadSha256,
  decryptBuffer,
  decryptJsonPayload,
  decryptSessionString,
  encryptBuffer,
  encryptJsonPayload,
  encryptSessionString,
  generateApiKey,
  generateId,
  hashApiKey,
  hashPasscode,
  redactSensitiveText,
  timingSafeCompareHex,
  verifyPasscode,
} from '@telestore/security';
import {
  buildEventEnvelope,
  buildFileManifestEnvelope,
  buildRecordEnvelope,
  parseAndValidateProtocolMessage,
} from '@telestore/storage-protocol';

describe('Unit: Configuration, Security & TELESTORE_V1 Protocol', () => {
  it('validates environment config with safe defaults and rejects invalid numeric bounds', () => {
    const cfg = loadConfig({ DATABASE_PATH: './data/test.sqlite', MAX_RECORD_BYTES: '65536' });
    expect(cfg.DATABASE_PATH).toBe('./data/test.sqlite');
    expect(cfg.MAX_RECORD_BYTES).toBe(65536);
    expect(cfg.API_PORT).toBe(3000);

    expect(() => loadConfig({ TELEGRAM_API_ID: 'not-a-number' })).toThrow();
    expect(() => loadConfig({ MAX_RECORD_BYTES: '10' })).toThrow();
  });

  it('generates IDs, canonical SHA-256 checksums, and hashes API keys securely', () => {
    const id1 = generateId('rec');
    const id2 = generateId('rec');
    expect(id1).toMatch(/^rec_[a-f0-9]{20}$/);
    expect(id1).not.toBe(id2);

    const hashA = computePayloadSha256({ b: 2, a: 1 });
    const hashB = computePayloadSha256({ a: 1, b: 2 });
    expect(hashA).toBe(hashB);

    const key = generateApiKey();
    expect(key.rawKey.startsWith('ts_live_')).toBe(true);
    expect(timingSafeCompareHex(hashApiKey(key.rawKey), key.keyHash)).toBe(true);
    expect(timingSafeCompareHex(hashApiKey('ts_live_wrong'), key.keyHash)).toBe(false);
  });

  it('hashes and verifies scrypt admin passcodes and AES-256-GCM payloads/sessions', () => {
    const hash = hashPasscode('super-secret-passcode');
    expect(verifyPasscode('super-secret-passcode', hash)).toBe(true);
    expect(verifyPasscode('wrong-passcode', hash)).toBe(false);

    const secret = 'master-encryption-key-2026';
    const blob = encryptJsonPayload({ title: 'Secret', count: 42 }, secret);
    expect(decryptJsonPayload(blob, secret)).toEqual({ title: 'Secret', count: 42 });
    expect(() => decryptJsonPayload(blob, 'wrong-key-1234')).toThrow();

    const buf = Buffer.from('binary-payload-bytes');
    const encBuf = encryptBuffer(buf, secret);
    expect(decryptBuffer(encBuf, secret).equals(buf)).toBe(true);

    const sessionEnc = encryptSessionString('1BVtsOH8Bu...', secret);
    expect(sessionEnc).not.toContain('1BVtsOH8Bu');
    expect(decryptSessionString(sessionEnc, secret)).toBe('1BVtsOH8Bu...');
  });

  it('validates record, metadata event, and file manifest envelopes and detects checksum tampering', () => {
    const recordEnv = buildRecordEnvelope({
      operationId: 'op_1',
      projectId: 'proj_1',
      collection: 'articles',
      recordId: 'rec_1',
      version: 1,
      payload: { title: 'Hello', views: 10 },
    });
    expect(recordEnv.protocol).toBe(TELESTORE_PROTOCOL);

    const parsed = parseAndValidateProtocolMessage(JSON.stringify(recordEnv));
    expect(parsed.valid).toBe(true);

    // Tamper payload without updating sha256
    const tampered = { ...recordEnv, payload: { title: 'Hacked', views: 999 } };
    const tamperedResult = parseAndValidateProtocolMessage(JSON.stringify(tampered));
    expect(tamperedResult.valid).toBe(false);
    if (!tamperedResult.valid) {
      expect(tamperedResult.isTeleStoreCandidate).toBe(true);
      expect(tamperedResult.error).toContain('checksum mismatch');
    }

    const evt = buildEventEnvelope({
      operationId: 'op_2',
      eventId: 'evt_1',
      eventType: 'collection.created',
      projectId: 'proj_1',
      collection: 'articles',
      targetId: 'articles',
    });
    expect(parseAndValidateProtocolMessage(JSON.stringify(evt)).valid).toBe(true);

    const manifest = buildFileManifestEnvelope({
      operationId: 'op_3',
      fileId: 'file_1',
      projectId: 'proj_1',
      filename: 'test.pdf',
      mimeType: 'application/pdf',
      totalBytes: 1024,
      sha256: 'a'.repeat(64),
      parts: [{ part_number: 1, telegram_message_id: 10, bytes: 1024, sha256: 'b'.repeat(64) }],
    });
    expect(parseAndValidateProtocolMessage(JSON.stringify(manifest)).valid).toBe(true);
  });

  it('redacts sensitive API keys, admin tokens, and session secrets', () => {
    const text = 'Error using Authorization ts_live_abc123XYZ and ts_adm_foo.bar api_hash=secret123';
    const redacted = redactSensitiveText(text);
    expect(redacted).not.toContain('ts_live_abc123XYZ');
    expect(redacted).not.toContain('ts_adm_foo.bar');
    expect(redacted).not.toContain('secret123');
  });
});
