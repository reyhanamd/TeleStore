import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { loadConfig } from '@telestore/shared';
import { DatabaseIndex } from '@telestore/database-index';
import { InMemoryTelegramTransport } from '@telestore/telegram-adapter';
import { TeleStoreEngine } from '@telestore/core';
import { createAdminToken } from '@telestore/security';
import { POST as createRecordRoute } from '@/app/api/v1/records/route';
import { GET as getAdminOverview } from '@/app/api/v1/admin/overview/route';
import { GET as getHealth } from '@/app/api/v1/health/route';

const cleanupDirs: string[] = [];

afterEach(() => {
  delete globalThis.__teleStoreEngineSingleton;
  while (cleanupDirs.length > 0) {
    fs.rmSync(cleanupDirs.pop()!, { recursive: true, force: true });
  }
});

function setupSecurityEngine(rateLimitMax = 5) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'telestore-sec-'));
  cleanupDirs.push(tempDir);
  const config = loadConfig({
    DATABASE_PATH: path.join(tempDir, 'sec.sqlite'),
    BACKUP_DIR: path.join(tempDir, 'backups'),
    RATE_LIMIT_MAX: String(rateLimitMax),
    MAX_RECORD_BYTES: '2048',
    LOG_LEVEL: 'error',
  });
  const index = new DatabaseIndex(config.DATABASE_PATH);
  const transport = new InMemoryTelegramTransport();
  const engine = new TeleStoreEngine({ config, index, transport });
  globalThis.__teleStoreEngineSingleton = engine;
  return { engine, index, transport };
}

describe('Security: Project Isolation, Key Revocation, Admin Boundaries, and Rate Limits', () => {
  it('enforces project isolation, rejects revoked/invalid keys, and enforces rate limits', async () => {
    const { engine } = setupSecurityEngine(3);

    const projA = await engine.createProject({ id: 'site-a', name: 'Site A' });
    const projB = await engine.createProject({ id: 'site-b', name: 'Site B' });

    const keyA = engine.createProjectApiKey({
      projectId: projA.id,
      name: 'Key A',
      permissions: 'read_write',
    });
    const keyBReadOnly = engine.createProjectApiKey({
      projectId: projB.id,
      name: 'Key B ReadOnly',
      permissions: 'read',
    });

    // Invalid key rejected
    expect(() => engine.authenticateProjectKey('ts_live_invalid_token')).toThrow(/not recognized/);

    // Read-only key blocked from write scope
    expect(() => engine.authenticateProjectKey(keyBReadOnly.rawKey, 'write')).toThrow(/read-only/);

    // Cross-project API route attempt rejected with 403
    const crossProjectReq = new NextRequest('http://localhost:3000/v1/records', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${keyA.rawKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        projectId: projB.id,
        collection: 'articles',
        data: { title: 'Cross-project intrusion' },
      }),
    });
    const crossResp = await createRecordRoute(crossProjectReq);
    expect(crossResp.status).toBe(403);

    // Public project API key blocked from administrative endpoints
    const adminProbeReq = new NextRequest('http://localhost:3000/v1/admin/overview', {
      method: 'GET',
      headers: { Authorization: `Bearer ${keyA.rawKey}` },
    });
    const adminProbeResp = await getAdminOverview(adminProbeReq);
    expect(adminProbeResp.status).toBe(403);

    // Valid admin token accesses overview
    const adminToken = createAdminToken();
    const validAdminReq = new NextRequest('http://localhost:3000/v1/admin/overview', {
      method: 'GET',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const validAdminResp = await getAdminOverview(validAdminReq);
    expect(validAdminResp.status).toBe(200);

    // Oversized payload rejected with 413
    const hugeReq = new NextRequest('http://localhost:3000/v1/records', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${keyA.rawKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        collection: 'articles',
        data: { huge: 'x'.repeat(4096) },
      }),
    });
    const hugeResp = await createRecordRoute(hugeReq);
    expect(hugeResp.status).toBe(413);

    // Rate limit enforced (3 requests/window configured; already made 2 authenticated calls above)
    engine.authenticateProjectKey(keyA.rawKey, 'read');
    expect(() => engine.authenticateProjectKey(keyA.rawKey, 'read')).toThrow(/rate limit/i);

    // Revoked key & disabled project blocked
    engine.revokeProjectApiKey(projA.id, keyA.key.id);
    expect(() => engine.authenticateProjectKey(keyA.rawKey, 'read')).toThrow(/revoked/);

    const keyBWrite = engine.createProjectApiKey({
      projectId: projB.id,
      name: 'Key B Write',
      permissions: 'read_write',
    });
    await engine.updateProject(projB.id, { status: 'disabled' });
    expect(() => engine.authenticateProjectKey(keyBWrite.rawKey, 'read')).toThrow(/disabled/);

    // Health endpoint succeeds without leaking secrets
    const healthResp = await getHealth(new NextRequest('http://localhost:3000/v1/health'));
    expect(healthResp.status).toBe(200);
    const healthJson = await healthResp.json();
    expect(healthJson.success).toBe(true);
    expect(JSON.stringify(healthJson)).not.toContain(keyA.rawKey);
  });
});
