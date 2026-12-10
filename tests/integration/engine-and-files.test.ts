import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '@telestore/shared';
import { DatabaseIndex } from '@telestore/database-index';
import { InMemoryTelegramTransport } from '@telestore/telegram-adapter';
import { TeleStoreEngine } from '@telestore/core';

function createTestEnv() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'telestore-int-'));
  const dbPath = path.join(tempDir, 'index.sqlite');
  const backupDir = path.join(tempDir, 'backups');
  const config = loadConfig({
    DATABASE_PATH: dbPath,
    BACKUP_DIR: backupDir,
    FILE_CHUNK_BYTES: '1024',
    MAX_UPLOAD_BYTES: '1048576',
    LOG_LEVEL: 'error',
  });
  const index = new DatabaseIndex(dbPath);
  const transport = new InMemoryTelegramTransport();
  const engine = new TeleStoreEngine({ config, index, transport });
  return { tempDir, dbPath, backupDir, engine, index, transport };
}

const cleanupDirs: string[] = [];

afterEach(() => {
  while (cleanupDirs.length > 0) {
    const dir = cleanupDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Integration: Engine CRUD, Versioning, Chunked Files, and Verified Backups', () => {
  it('creates projects, collections, immutable record versions, restores versions, and handles tombstones', async () => {
    const ctx = createTestEnv();
    cleanupDirs.push(ctx.tempDir);

    const project = await ctx.engine.createProject({
      id: 'tafseel',
      name: 'Tafseel Al-Quran',
      description: 'Islamic educational site',
    });
    expect(project.id).toBe('tafseel');

    const col = await ctx.engine.createCollection({
      projectId: project.id,
      name: 'surahs',
      description: 'Surah index',
    });
    expect(col.name).toBe('surahs');

    // Create v1
    const v1 = await ctx.engine.createRecord({
      projectId: project.id,
      collection: 'surahs',
      recordId: 'surah_001',
      data: { name: 'Al-Fatihah', ayahs: 7 },
      idempotencyKey: 'idem-create-1',
    });
    expect(v1.record.currentVersion).toBe(1);

    // Idempotent retry returns same record without duplicate
    const v1Dup = await ctx.engine.createRecord({
      projectId: project.id,
      collection: 'surahs',
      recordId: 'surah_001',
      data: { name: 'Al-Fatihah', ayahs: 7 },
      idempotencyKey: 'idem-create-1',
    });
    expect(v1Dup.operationId).toBe(v1.operationId);

    // Prevent accidental overwrite on duplicate ID
    await expect(
      ctx.engine.createRecord({
        projectId: project.id,
        collection: 'surahs',
        recordId: 'surah_001',
        data: { name: 'Overwrite' },
      })
    ).rejects.toThrow(/already exists/);

    // Update to v2 with expectedVersion check
    await expect(
      ctx.engine.updateRecord({
        projectId: project.id,
        recordId: 'surah_001',
        data: { name: 'Conflict' },
        expectedVersion: 99,
      })
    ).rejects.toThrow(/Version conflict/);

    const v2 = await ctx.engine.updateRecord({
      projectId: project.id,
      recordId: 'surah_001',
      data: { name: 'Al-Fatihah', ayahs: 7, revelation: 'Makki' },
      expectedVersion: 1,
    });
    expect(v2.record.currentVersion).toBe(2);

    // Restore v1 as v3
    const v3 = await ctx.engine.restoreRecordVersion(project.id, 'surah_001', 1);
    expect(v3.record.currentVersion).toBe(3);
    expect(v3.record.data).toEqual({ name: 'Al-Fatihah', ayahs: 7 });

    const history = ctx.index.listRecordVersions(project.id, 'surah_001');
    expect(history.map((h) => h.version)).toEqual([3, 2, 1]);

    // Rename collection
    await ctx.engine.renameCollection(project.id, 'surahs', 'chapters');
    const fetched = ctx.engine.getRecord(project.id, 'surah_001');
    expect(fetched.collection).toBe('chapters');

    // Logical delete hides record
    await ctx.engine.deleteRecord(project.id, 'surah_001');
    expect(() => ctx.engine.getRecord(project.id, 'surah_001')).toThrow(/not found/);

    // Physical purge requires confirm=true
    await expect(ctx.engine.purgeRecord(project.id, 'surah_001', false)).rejects.toThrow(/confirm=true/);
    await ctx.engine.purgeRecord(project.id, 'surah_001', true);
    expect(ctx.index.getRecord(project.id, 'surah_001', true)).toBeNull();
  });

  it('encrypts, chunks, uploads, downloads, verifies, and backs up files and records', async () => {
    const ctx = createTestEnv();
    cleanupDirs.push(ctx.tempDir);

    const project = await ctx.engine.createProject({ id: 'portfolio', name: 'Portfolio' });

    // Encrypted record
    const rec = await ctx.engine.createRecord({
      projectId: project.id,
      collection: 'secrets',
      data: { note: 'confidential' },
      encrypt: true,
      encryptionKey: 'my-secret-key-2026',
    });
    expect(rec.record.encrypted).toBe(true);
    expect(JSON.stringify(rec.record.data)).not.toContain('confidential');
    const decryptedRec = ctx.engine.getRecord(project.id, rec.record.id, 'my-secret-key-2026');
    expect(decryptedRec.data).toEqual({ note: 'confidential' });

    // Chunked file upload (> 3 chunks since FILE_CHUNK_BYTES=1024)
    const rawFile = Buffer.alloc(3500, 'T');
    const uploaded = await ctx.engine.files.uploadFile({
      projectId: project.id,
      filename: 'spec.bin',
      mimeType: 'application/octet-stream',
      buffer: rawFile,
      encrypt: true,
      encryptionKey: 'file-key-9999',
    });
    expect(uploaded.file.partCount).toBeGreaterThanOrEqual(4);
    expect(uploaded.file.status).toBe('ready');

    const downloaded = await ctx.engine.files.downloadFile(project.id, uploaded.file.id, 'file-key-9999');
    expect(downloaded.buffer.equals(rawFile)).toBe(true);

    // Unencrypted record + unencrypted file backup & restore
    await ctx.engine.createRecord({
      projectId: project.id,
      collection: 'posts',
      recordId: 'post_1',
      data: { title: 'Backup Test' },
    });
    const backup = await ctx.engine.createBackup({ projectId: project.id });
    expect(backup.verification.verified).toBe(true);
    expect(backup.manifest.recordCount).toBe(2);

    // Delete record locally and restore missing_only
    ctx.index.purgeRecordPhysically(project.id, 'post_1');
    const restoreReport = await ctx.engine.restoreBackup({
      backupId: backup.manifest.backupId,
      mode: 'missing_only',
    });
    expect(restoreReport.restoredRecords).toBe(1);
    expect(ctx.engine.getRecord(project.id, 'post_1').data).toEqual({ title: 'Backup Test' });
  });
});
