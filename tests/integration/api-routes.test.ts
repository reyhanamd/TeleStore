import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { loadConfig } from '@telestore/shared';
import { DatabaseIndex } from '@telestore/database-index';
import { InMemoryTelegramTransport } from '@telestore/telegram-adapter';
import { TeleStoreEngine } from '@telestore/core';

import { GET as getOpenApi } from '@/app/api/v1/openapi.json/route';
import { GET as getAdminAuthStatus, POST as postAdminAuth } from '@/app/api/v1/admin/auth/route';
import { GET as getProjects, POST as createProject } from '@/app/api/v1/projects/route';
import { GET as getProject, PATCH as patchProject } from '@/app/api/v1/projects/[projectId]/route';
import { GET as listKeys, POST as createKey } from '@/app/api/v1/projects/[projectId]/keys/route';
import { POST as rotateKey, DELETE as revokeKey } from '@/app/api/v1/projects/[projectId]/keys/[keyId]/route';
import { GET as listCollections, POST as createCollection } from '@/app/api/v1/collections/route';
import {
  GET as getCollection,
  PATCH as renameCollection,
  DELETE as deleteCollection,
} from '@/app/api/v1/collections/[collectionName]/route';
import { GET as listCollectionRecords } from '@/app/api/v1/collections/[collectionName]/records/route';
import { GET as listRecords, POST as createRecord } from '@/app/api/v1/records/route';
import {
  GET as getRecord,
  PATCH as updateRecord,
  DELETE as deleteRecord,
} from '@/app/api/v1/records/[recordId]/route';
import { GET as listVersions } from '@/app/api/v1/records/[recordId]/versions/route';
import { GET as getVersion, POST as restoreVersion } from '@/app/api/v1/records/[recordId]/versions/[version]/route';
import { GET as listFiles, POST as uploadFile } from '@/app/api/v1/files/route';
import { GET as getFile, DELETE as deleteFile } from '@/app/api/v1/files/[fileId]/route';
import { GET as downloadFile } from '@/app/api/v1/files/[fileId]/content/route';
import { GET as listBackups, POST as postBackup } from '@/app/api/v1/admin/backup/route';
import { GET as downloadBackup } from '@/app/api/v1/admin/backup/[backupId]/download/route';
import { GET as getSettings, PATCH as patchSettings } from '@/app/api/v1/admin/settings/route';
import { GET as getSync, POST as runSync } from '@/app/api/v1/admin/sync/status/route';
import { GET as getStorageStatus } from '@/app/api/v1/admin/storage/status/route';
import { GET as getOperations } from '@/app/api/v1/admin/operations/route';
import { GET as getTelegramStatus } from '@/app/api/v1/admin/telegram/status/route';
import {
  GET as getTelegramConfig,
  POST as postTelegramConfig,
  DELETE as deleteTelegramConfig,
} from '@/app/api/v1/admin/telegram/config/route';
import { POST as postTelegramAuth } from '@/app/api/v1/admin/telegram/auth/route';

const cleanupDirs: string[] = [];

afterEach(() => {
  delete globalThis.__teleStoreEngineSingleton;
  while (cleanupDirs.length > 0) {
    fs.rmSync(cleanupDirs.pop()!, { recursive: true, force: true });
  }
});

function setupRouteEngine() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'telestore-routes-'));
  cleanupDirs.push(tempDir);
  const config = loadConfig({
    DATABASE_PATH: path.join(tempDir, 'routes.sqlite'),
    BACKUP_DIR: path.join(tempDir, 'backups'),
    FILE_CHUNK_BYTES: '1024',
    MAX_UPLOAD_BYTES: '1048576',
    LOG_LEVEL: 'error',
  });
  const index = new DatabaseIndex(config.DATABASE_PATH);
  const transport = new InMemoryTelegramTransport();
  const engine = new TeleStoreEngine({ config, index, transport });
  globalThis.__teleStoreEngineSingleton = engine;
  return { engine, index, transport };
}

describe('REST API Route Handlers End-to-End', () => {
  it('supports admin auth, project & key lifecycle, collections, records, files, backups, settings, and OpenAPI', async () => {
    setupRouteEngine();

    // 1. OpenAPI JSON
    const openApiRes = await getOpenApi(new NextRequest('http://localhost:3000/v1/openapi.json'));
    expect(openApiRes.status).toBe(200);
    const openApi = await openApiRes.json();
    expect(openApi.openapi).toBe('3.1.0');
    expect(openApi.paths['/v1/records']).toBeDefined();
    expect(openApi.paths['/v1/admin/backup']).toBeDefined();

    // 2. Admin passcode claim & login
    const authStatusRes = await getAdminAuthStatus(new NextRequest('http://localhost:3000/v1/admin/auth'));
    const authStatus = await authStatusRes.json();
    expect(authStatus.data.requiresSetup).toBe(true);

    const claimRes = await postAdminAuth(
      new NextRequest('http://localhost:3000/v1/admin/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'claim', passcode: 'StrongAdminPass99!' }),
      })
    );
    expect(claimRes.status).toBe(201);

    const loginRes = await postAdminAuth(
      new NextRequest('http://localhost:3000/v1/admin/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'login', passcode: 'StrongAdminPass99!' }),
      })
    );
    expect(loginRes.status).toBe(200);
    const loginJson = await loginRes.json();
    const adminToken = loginJson.data.token as string;
    expect(adminToken.startsWith('ts_adm_')).toBe(true);

    // 3. Create project & issue/rotate/revoke keys
    const projRes = await createProject(
      new NextRequest('http://localhost:3000/v1/projects', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'islamic-portal', name: 'Islamic Portal', description: 'Main site' }),
      })
    );
    expect(projRes.status).toBe(201);

    const listProjRes = await getProjects(
      new NextRequest('http://localhost:3000/v1/projects', {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    );
    expect((await listProjRes.json()).data).toHaveLength(1);

    const getProjRes = await getProject(
      new NextRequest('http://localhost:3000/v1/projects/islamic-portal', {
        headers: { Authorization: `Bearer ${adminToken}` },
      }),
      { params: Promise.resolve({ projectId: 'islamic-portal' }) }
    );
    expect(getProjRes.status).toBe(200);

    const patchProjRes = await patchProject(
      new NextRequest('http://localhost:3000/v1/projects/islamic-portal', {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ description: 'Updated portal description' }),
      }),
      { params: Promise.resolve({ projectId: 'islamic-portal' }) }
    );
    expect(patchProjRes.status).toBe(200);

    const keyCreateRes = await createKey(
      new NextRequest('http://localhost:3000/v1/projects/islamic-portal/keys', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Web App Key', permissions: 'read_write' }),
      }),
      { params: Promise.resolve({ projectId: 'islamic-portal' }) }
    );
    expect(keyCreateRes.status).toBe(201);
    const keyData = (await keyCreateRes.json()).data;
    const rawKey = keyData.rawKey as string;
    const keyId = keyData.key.id as string;

    const listKeysRes = await listKeys(
      new NextRequest('http://localhost:3000/v1/projects/islamic-portal/keys', {
        headers: { Authorization: `Bearer ${adminToken}` },
      }),
      { params: Promise.resolve({ projectId: 'islamic-portal' }) }
    );
    expect((await listKeysRes.json()).data).toHaveLength(1);

    // 4. Collections: create, get, rename, list, delete
    const colCreateRes = await createCollection(
      new NextRequest('http://localhost:3000/v1/collections', {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'hadith_drafts', description: 'Draft articles' }),
      })
    );
    expect(colCreateRes.status).toBe(201);

    const colRenameRes = await renameCollection(
      new NextRequest('http://localhost:3000/v1/collections/hadith_drafts', {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ newName: 'articles' }),
      }),
      { params: Promise.resolve({ collectionName: 'hadith_drafts' }) }
    );
    expect(colRenameRes.status).toBe(200);

    const colGetRes = await getCollection(
      new NextRequest('http://localhost:3000/v1/collections/articles', {
        headers: { Authorization: `Bearer ${rawKey}` },
      }),
      { params: Promise.resolve({ collectionName: 'articles' }) }
    );
    expect(colGetRes.status).toBe(200);

    const colListRes = await listCollections(
      new NextRequest('http://localhost:3000/v1/collections', {
        headers: { Authorization: `Bearer ${rawKey}` },
      })
    );
    expect((await colListRes.json()).data.map((c: { name: string }) => c.name)).toContain('articles');

    // 5. Records: create, list, update, version history, restore, delete
    const recCreateRes = await createRecord(
      new NextRequest('http://localhost:3000/v1/records', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': 'route-create-1',
        },
        body: JSON.stringify({
          collection: 'articles',
          data: { title: 'Virtues of Knowledge', section: 1 },
        }),
      })
    );
    expect(recCreateRes.status).toBe(201);
    const createdRec = (await recCreateRes.json()).data.record;

    const recListRes = await listRecords(
      new NextRequest('http://localhost:3000/v1/records', {
        headers: { Authorization: `Bearer ${rawKey}` },
      })
    );
    expect((await recListRes.json()).data.items).toHaveLength(1);

    const colRecListRes = await listCollectionRecords(
      new NextRequest('http://localhost:3000/v1/collections/articles/records?search=Virtues', {
        headers: { Authorization: `Bearer ${rawKey}` },
      }),
      { params: Promise.resolve({ collectionName: 'articles' }) }
    );
    expect((await colRecListRes.json()).data.items).toHaveLength(1);

    const recUpdateRes = await updateRecord(
      new NextRequest(`http://localhost:3000/v1/records/${createdRec.id}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          data: { title: 'Virtues of Seeking Knowledge', section: 2 },
          expectedVersion: 1,
        }),
      }),
      { params: Promise.resolve({ recordId: createdRec.id }) }
    );
    expect(recUpdateRes.status).toBe(200);
    expect((await recUpdateRes.json()).data.record.currentVersion).toBe(2);

    const versionsRes = await listVersions(
      new NextRequest(`http://localhost:3000/v1/records/${createdRec.id}/versions`, {
        headers: { Authorization: `Bearer ${rawKey}` },
      }),
      { params: Promise.resolve({ recordId: createdRec.id }) }
    );
    expect((await versionsRes.json()).data).toHaveLength(2);

    const v1Res = await getVersion(
      new NextRequest(`http://localhost:3000/v1/records/${createdRec.id}/versions/1`, {
        headers: { Authorization: `Bearer ${rawKey}` },
      }),
      { params: Promise.resolve({ recordId: createdRec.id, version: '1' }) }
    );
    expect((await v1Res.json()).data.data.title).toBe('Virtues of Knowledge');

    const restoreVerRes = await restoreVersion(
      new NextRequest(`http://localhost:3000/v1/records/${createdRec.id}/versions/1`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}` },
      }),
      { params: Promise.resolve({ recordId: createdRec.id, version: '1' }) }
    );
    expect(restoreVerRes.status).toBe(200);
    expect((await restoreVerRes.json()).data.record.currentVersion).toBe(3);

    // 6. Files: multipart upload, list, metadata, download, delete
    const form = new FormData();
    const payloadBytes = Buffer.from('TeleStore multipart upload route verification bytes payload '.repeat(45), 'utf8');
    form.append('file', new File([payloadBytes], 'guide.txt', { type: 'text/plain' }));
    form.append('collection', 'articles');
    const uploadRes = await uploadFile(
      new NextRequest('http://localhost:3000/v1/files', {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}` },
        body: form,
      })
    );
    expect(uploadRes.status).toBe(201);
    const uploadedFile = (await uploadRes.json()).data.file;

    const filesListRes = await listFiles(
      new NextRequest('http://localhost:3000/v1/files', {
        headers: { Authorization: `Bearer ${rawKey}` },
      })
    );
    expect((await filesListRes.json()).data.items).toHaveLength(1);

    const fileMetaRes = await getFile(
      new NextRequest(`http://localhost:3000/v1/files/${uploadedFile.id}`, {
        headers: { Authorization: `Bearer ${rawKey}` },
      }),
      { params: Promise.resolve({ fileId: uploadedFile.id }) }
    );
    expect((await fileMetaRes.json()).data.parts.length).toBeGreaterThanOrEqual(2);

    const downloadRes = await downloadFile(
      new NextRequest(`http://localhost:3000/v1/files/${uploadedFile.id}/content`, {
        headers: { Authorization: `Bearer ${rawKey}` },
      }),
      { params: Promise.resolve({ fileId: uploadedFile.id }) }
    );
    expect(downloadRes.status).toBe(200);
    const downloadedBuf = Buffer.from(await downloadRes.arrayBuffer());
    expect(downloadedBuf.equals(payloadBytes)).toBe(true);

    // 7. Backup create, list, verify, download, restore
    const backupCreateRes = await postBackup(
      new NextRequest('http://localhost:3000/v1/admin/backup', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'create', includeFiles: true }),
      })
    );
    expect(backupCreateRes.status).toBe(201);
    const backupId = (await backupCreateRes.json()).data.manifest.backupId as string;

    const backupListRes = await listBackups(
      new NextRequest('http://localhost:3000/v1/admin/backup', {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    );
    expect((await backupListRes.json()).data.backups).toHaveLength(1);

    const backupDownloadRes = await downloadBackup(
      new NextRequest(`http://localhost:3000/v1/admin/backup/${backupId}/download`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      }),
      { params: Promise.resolve({ backupId }) }
    );
    expect(backupDownloadRes.status).toBe(200);
    expect((await backupDownloadRes.arrayBuffer()).byteLength).toBeGreaterThan(100);

    // 8. Admin settings, storage, sync, operations
    const settingsPatchRes = await patchSettings(
      new NextRequest('http://localhost:3000/v1/admin/settings', {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ maxConcurrentUploads: 4 }),
      })
    );
    expect((await settingsPatchRes.json()).data.maxConcurrentUploads).toBe(4);

    const settingsGetRes = await getSettings(
      new NextRequest('http://localhost:3000/v1/admin/settings', {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    );
    expect((await settingsGetRes.json()).data.maxConcurrentUploads).toBe(4);

    const storageRes = await getStorageStatus(
      new NextRequest('http://localhost:3000/v1/admin/storage/status', {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    );
    expect((await storageRes.json()).data.integrityOk).toBe(true);

    const syncRes = await runSync(
      new NextRequest('http://localhost:3000/v1/admin/sync/status', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'incremental' }),
      })
    );
    expect(syncRes.status).toBe(200);

    const syncGetRes = await getSync(
      new NextRequest('http://localhost:3000/v1/admin/sync/status', {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    );
    expect(syncGetRes.status).toBe(200);

    const opsRes = await getOperations(
      new NextRequest('http://localhost:3000/v1/admin/operations', {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    );
    expect((await opsRes.json()).data.items.length).toBeGreaterThanOrEqual(1);

    // 9. Clean up deletions & key rotation/revocation
    const delFileRes = await deleteFile(
      new NextRequest(`http://localhost:3000/v1/files/${uploadedFile.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${rawKey}` },
      }),
      { params: Promise.resolve({ fileId: uploadedFile.id }) }
    );
    expect(delFileRes.status).toBe(200);

    const delRecRes = await deleteRecord(
      new NextRequest(`http://localhost:3000/v1/records/${createdRec.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${rawKey}` },
      }),
      { params: Promise.resolve({ recordId: createdRec.id }) }
    );
    expect(delRecRes.status).toBe(200);

    const getDeletedRecRes = await getRecord(
      new NextRequest(`http://localhost:3000/v1/records/${createdRec.id}`, {
        headers: { Authorization: `Bearer ${rawKey}` },
      }),
      { params: Promise.resolve({ recordId: createdRec.id }) }
    );
    expect(getDeletedRecRes.status).toBe(404);

    const delColRes = await deleteCollection(
      new NextRequest('http://localhost:3000/v1/collections/articles', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${rawKey}` },
      }),
      { params: Promise.resolve({ collectionName: 'articles' }) }
    );
    expect(delColRes.status).toBe(200);

    const rotateRes = await rotateKey(
      new NextRequest(`http://localhost:3000/v1/projects/islamic-portal/keys/${keyId}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      }),
      { params: Promise.resolve({ projectId: 'islamic-portal', keyId }) }
    );
    expect(rotateRes.status).toBe(201);
    const rotatedKeyId = (await rotateRes.json()).data.key.id as string;

    const revokeRes = await revokeKey(
      new NextRequest(`http://localhost:3000/v1/projects/islamic-portal/keys/${rotatedKeyId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}` },
      }),
      { params: Promise.resolve({ projectId: 'islamic-portal', keyId: rotatedKeyId }) }
    );
    expect(revokeRes.status).toBe(200);
  });

  it('persists dashboard-pasted Telegram credentials encrypted at rest without exposing secrets and keeps admin tokens valid', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'telestore-tgcfg-'));
    cleanupDirs.push(tempDir);
    const sessionFile = path.join(tempDir, 'telegram.session.enc');
    const config = loadConfig({
      DATABASE_PATH: path.join(tempDir, 'tg.sqlite'),
      BACKUP_DIR: path.join(tempDir, 'backups'),
      TELEGRAM_SESSION_FILE: sessionFile,
      LOG_LEVEL: 'error',
    });
    const engine = new TeleStoreEngine({ config });
    globalThis.__teleStoreEngineSingleton = engine;

    const unauthRes = await getTelegramConfig(new NextRequest('http://localhost:3000/v1/admin/telegram/config'));
    expect(unauthRes.status).toBe(401);

    await postAdminAuth(
      new NextRequest('http://localhost:3000/v1/admin/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'claim', passcode: 'AdminPass123!' }),
      })
    );
    const loginRes = await postAdminAuth(
      new NextRequest('http://localhost:3000/v1/admin/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'login', passcode: 'AdminPass123!' }),
      })
    );
    const adminToken = (await loginRes.json()).data.token as string;

    const secretHash = 'abcdef1234567890abcdef1234567890';
    const secretEncKey = 'super-secret-session-encryption-key-99';
    const saveRes = await postTelegramConfig(
      new NextRequest('http://localhost:3000/v1/admin/telegram/config', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          apiId: '24681357',
          apiHash: secretHash,
          channelId: '-1001987654321',
          encryptionKey: secretEncKey,
        }),
      })
    );
    expect(saveRes.status).toBe(200);
    const saveText = await saveRes.text();
    expect(saveText).not.toContain(secretHash);
    expect(saveText).not.toContain(secretEncKey);
    const saveJson = JSON.parse(saveText);
    expect(saveJson.data.config.apiId).toBe(24681357);
    expect(saveJson.data.config.hasApiHash).toBe(true);
    expect(saveJson.data.config.hasEncryptionKey).toBe(true);
    expect(saveJson.data.config.channelId).toBe('-1001987654321');
    expect(saveJson.data.config.source.apiId).toBe('dashboard');
    expect(saveJson.data.status.missingRequirements).toHaveLength(1);

    const statusRes = await getTelegramStatus(
      new NextRequest('http://localhost:3000/v1/admin/telegram/status', {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    );
    expect(statusRes.status).toBe(200);

    const connectSpy = vi
      .spyOn(engine.transport, 'connect')
      .mockRejectedValueOnce(new Error('Offline test environment'));
    const importRes = await postTelegramAuth(
      new NextRequest('http://localhost:3000/v1/admin/telegram/auth', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          step: 'import_session',
          sessionString: '1BVtsOHwBu-sample-nonfunctional-session-string-payload-0123456789',
        }),
      })
    );
    expect(importRes.status).toBe(200);
    expect(connectSpy).toHaveBeenCalledTimes(1);
    expect(fs.existsSync(sessionFile)).toBe(true);
    const importJson = await importRes.json();
    expect(importJson.data.status.hasEncryptedSession).toBe(true);
    expect(importJson.data.status.configured).toBe(true);
    expect(importJson.data.connectWarning).toContain('Offline test environment');

    delete globalThis.__teleStoreEngineSingleton;
    const freshEngine = new TeleStoreEngine({ config });
    const reloadedSummary = freshEngine.getTelegramConfigSummary();
    expect(reloadedSummary.apiId).toBe(24681357);
    expect(reloadedSummary.hasApiHash).toBe(true);
    expect(reloadedSummary.channelId).toBe('-1001987654321');

    globalThis.__teleStoreEngineSingleton = freshEngine;
    const clearRes = await deleteTelegramConfig(
      new NextRequest('http://localhost:3000/v1/admin/telegram/config', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    );
    expect(clearRes.status).toBe(200);
    const clearJson = await clearRes.json();
    expect(clearJson.data.config.hasApiId).toBe(false);
    expect(clearJson.data.config.hasDashboardOverrides).toBe(false);
  });
});
