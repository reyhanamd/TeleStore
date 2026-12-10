import crypto from 'node:crypto';
import { TeleStoreError } from '@telestore/shared';

export function generateId(prefix: string): string {
  const rand = crypto.randomBytes(10).toString('hex');
  return `${prefix}_${rand}`;
}

export function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  const entries = keys
    .filter((k) => obj[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`);
  return `{${entries.join(',')}}`;
}

export function computePayloadSha256(payload: unknown): string {
  return sha256Hex(canonicalJson(payload));
}

export interface GeneratedApiKey {
  rawKey: string;
  keyHash: string;
  keyPrefix: string;
}

export function generateApiKey(): GeneratedApiKey {
  const secretPart = crypto.randomBytes(24).toString('base64url');
  const rawKey = `ts_live_${secretPart}`;
  const keyHash = hashApiKey(rawKey);
  const keyPrefix = rawKey.slice(0, 14);
  return { rawKey, keyHash, keyPrefix };
}

export function hashApiKey(rawKey: string): string {
  return sha256Hex(rawKey.trim());
}

export function timingSafeCompareHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length !== bufB.length || bufA.length === 0) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function hashPasscode(passcode: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPasscode(passcode: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, salt, expectedHex] = parts;
  const derived = crypto.scryptSync(passcode, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) {
    return false;
  }
  return crypto.timingSafeEqual(derived, expected);
}

function deriveAesKey(masterSecret: string, context = 'telestore-aes-256-gcm'): Buffer {
  if (!masterSecret || masterSecret.length < 8) {
    throw new TeleStoreError(
      'VALIDATION_ERROR',
      'Encryption key must be at least 8 characters',
      400,
      false
    );
  }
  return crypto.createHash('sha256').update(`${context}:${masterSecret}`).digest();
}

export interface EncryptedBlob {
  alg: 'aes-256-gcm';
  iv: string;
  tag: string;
  ciphertext: string;
}

export function encryptBuffer(plaintext: Buffer, masterSecret: string): Buffer {
  const key = deriveAesKey(masterSecret, 'telestore-file-gcm');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]);
}

export function decryptBuffer(packed: Buffer, masterSecret: string): Buffer {
  if (packed.length < 28) {
    throw new TeleStoreError('INTEGRITY_ERROR', 'Encrypted payload is truncated or corrupt', 400, false);
  }
  const key = deriveAesKey(masterSecret, 'telestore-file-gcm');
  const iv = packed.subarray(0, 12);
  const tag = packed.subarray(12, 28);
  const ciphertext = packed.subarray(28);
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new TeleStoreError(
      'INTEGRITY_ERROR',
      'Decryption failed. Verify your encryption key and payload integrity.',
      400,
      false
    );
  }
}

export function encryptJsonPayload(data: unknown, masterSecret: string): EncryptedBlob {
  const key = deriveAesKey(masterSecret, 'telestore-record-gcm');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(data), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    alg: 'aes-256-gcm',
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
  };
}

export function decryptJsonPayload(blob: EncryptedBlob, masterSecret: string): Record<string, unknown> {
  const key = deriveAesKey(masterSecret, 'telestore-record-gcm');
  const iv = Buffer.from(blob.iv, 'base64');
  const tag = Buffer.from(blob.tag, 'base64');
  const ciphertext = Buffer.from(blob.ciphertext, 'base64');
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return JSON.parse(decrypted.toString('utf8')) as Record<string, unknown>;
  } catch {
    throw new TeleStoreError(
      'INTEGRITY_ERROR',
      'Failed to decrypt encrypted record. Encryption key may be invalid or missing.',
      400,
      false
    );
  }
}

export function encryptSessionString(sessionString: string, encryptionKey: string): string {
  const blob = encryptJsonPayload({ sessionString }, encryptionKey);
  return JSON.stringify(blob);
}

export function decryptSessionString(encryptedPayload: string, encryptionKey: string): string {
  const parsed = JSON.parse(encryptedPayload) as EncryptedBlob;
  const result = decryptJsonPayload(parsed, encryptionKey) as { sessionString?: string };
  if (!result.sessionString) {
    throw new TeleStoreError('INTEGRITY_ERROR', 'Corrupted Telegram session envelope', 500, false);
  }
  return result.sessionString;
}

declare global {
  var __teleStoreAdminSigningSecret: string | undefined;
}

export function getAdminSigningSecret(): string {
  const envSecret =
    process.env.TELEGRAM_SESSION_ENCRYPTION_KEY || process.env.TELESTORE_ADMIN_PASSCODE;
  if (envSecret) return envSecret;
  if (!globalThis.__teleStoreAdminSigningSecret) {
    globalThis.__teleStoreAdminSigningSecret = crypto.randomBytes(32).toString('hex');
  }
  return globalThis.__teleStoreAdminSigningSecret;
}

export function setGlobalAdminSigningSecret(secret: string): void {
  globalThis.__teleStoreAdminSigningSecret = secret;
}

export function createAdminToken(ttlSeconds = 60 * 60 * 12, secretOverride?: string): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const nonce = crypto.randomBytes(8).toString('hex');
  const payload = Buffer.from(JSON.stringify({ role: 'admin', exp, nonce })).toString('base64url');
  const sig = crypto
    .createHmac('sha256', secretOverride || getAdminSigningSecret())
    .update(payload)
    .digest('base64url');
  return `ts_adm_${payload}.${sig}`;
}

export function verifyAdminToken(token: string, secretOverride?: string): boolean {
  if (!token.startsWith('ts_adm_')) {
    return false;
  }
  const raw = token.slice('ts_adm_'.length);
  const dotIdx = raw.indexOf('.');
  if (dotIdx <= 0) {
    return false;
  }
  const payload = raw.slice(0, dotIdx);
  const sig = raw.slice(dotIdx + 1);
  const expectedSig = crypto
    .createHmac('sha256', secretOverride || getAdminSigningSecret())
    .update(payload)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return false;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      role?: string;
      exp?: number;
    };
    if (parsed.role !== 'admin' || typeof parsed.exp !== 'number') {
      return false;
    }
    return parsed.exp > Math.floor(Date.now() / 1000);
  } catch {
    return false;
  }
}

export function redactSensitiveText(input: string): string {
  return input
    .replace(/ts_live_[A-Za-z0-9_-]+/g, 'ts_live_[REDACTED]')
    .replace(/ts_adm_[A-Za-z0-9_.-]+/g, 'ts_adm_[REDACTED]')
    .replace(/(api_hash|session|password|passcode|token|secret)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]');
}

interface RateBucket {
  count: number;
  resetAt: number;
}

export class InMemoryRateLimiter {
  private readonly buckets = new Map<string, RateBucket>();

  check(key: string, maxRequests: number, windowMs: number): { allowed: boolean; remaining: number; resetAt: number } {
    const now = Date.now();
    const existing = this.buckets.get(key);
    if (!existing || existing.resetAt <= now) {
      const next: RateBucket = { count: 1, resetAt: now + windowMs };
      this.buckets.set(key, next);
      return { allowed: true, remaining: Math.max(0, maxRequests - 1), resetAt: next.resetAt };
    }
    existing.count += 1;
    if (existing.count > maxRequests) {
      return { allowed: false, remaining: 0, resetAt: existing.resetAt };
    }
    return { allowed: true, remaining: Math.max(0, maxRequests - existing.count), resetAt: existing.resetAt };
  }
}
