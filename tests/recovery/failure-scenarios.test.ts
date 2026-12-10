import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '@telestore/shared';
import { DatabaseIndex } from '@telestore/database-index';
import { InMemoryTelegramTransport } from '@telestore/telegram-adapter';
import { TeleStoreEngine } from '@telestore/core';

const cleanupDirs: string[] = [];

function createRecoveryEnv() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'telestore-rec-'));
  cleanupDirs.push(tempDir);
  const dbPath = path.join(tempDir, 'index.sqlite');
  const backupDir = path.join(tempDir, 'backups');
  const config = loadConfig({
    DATABASE_PATH: dbPath,
    BACKUP_DIR: backupDir,
    FILE_CHUNK_BYTES: '1024',
    LOG_LEVEL: 'error',
  });
  const index = new DatabaseIndex(dbPath);
  const transport = new InMemoryTelegramTransport();
  const engine = new TeleStoreEngine({ config, index, transport });
  return { tempDir, dbPath, config, index, transport, engine };
}

afterEach(() => {
  while (cleanupDirs.length > 0) {
    fs.rmSync(cleanupDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Recovery: Disaster & Failure Scenarios (Section 20.4)', () => {
  it('Scenario A: deletes SQLite index completely and rebuilds all records and files from Telegram history', async () => {
    const ctx = createRecoveryEnv();
    const project = await ctx.engine.createProject({ id: 'docs-site', name: 'Docs Site' });
    await ctx.engine.createCollection({ projectId: project.id, name: 'guides' });
    await ctx.engine.createRecord({
      projectId: project.id,
      collection: 'guides',
      recordId: 'guide_1',
      data: { title: 'Recoverable Record', step: 1 },
    });
    await ctx.engine.updateRecord({
      projectId: project.id,
      recordId: 'guide_1',
      data: { title: 'Recoverable Record v2', step: 2 },
    });
    const uploaded = await ctx.engine.files.uploadFile({
      projectId: project.id,
      filename: 'manual.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('TeleStore recovery manual contents'),
    });

    // Simulate catastrophic loss of local SQLite database
    ctx.index.close();
    fs.unlinkSync(ctx.dbPath);

    // Restart with fresh empty SQLite DB and same remote Telegram transport
    const freshIndex = new DatabaseIndex(ctx.dbPath);
    const freshEngine = new TeleStoreEngine({
      config: ctx.config,
      index: freshIndex,
      transport: ctx.transport,
    });
    expect(freshIndex.listProjects()).toHaveLength(0);

    const rebuild = await freshEngine.runSync('complete_rebuild');
    expect(rebuild.applied).toBeGreaterThan(0);

    const recoveredRec = freshEngine.getRecord('docs-site', 'guide_1');
    expect(recoveredRec.currentVersion).toBe(2);
    expect(recoveredRec.data).toEqual({ title: 'Recoverable Record v2', step: 2 });

    const downloaded = await freshEngine.files.downloadFile('docs-site', uploaded.file.id);
    expect(downloaded.buffer.toString('utf8')).toBe('TeleStore recovery manual contents');
  });

  it('Scenario B: resumes interrupted chunked upload without re-uploading confirmed parts', async () => {
    const ctx = createRecoveryEnv();
    const project = await ctx.engine.createProject({ id: 'files-proj', name: 'Files' });
    const payload = Buffer.alloc(3200, 'A');

    // Simulate interruption after 2nd document upload
    const origUpload = ctx.transport.uploadDocument.bind(ctx.transport);
    let uploadCalls = 0;
    ctx.transport.uploadDocument = async (opts) => {
      uploadCalls += 1;
      if (uploadCalls === 3) {
        ctx.transport.simulateUnavailable = true;
      }
      return origUpload(opts);
    };

    await expect(
      ctx.engine.files.uploadFile({
        projectId: project.id,
        filename: 'large.bin',
        mimeType: 'application/octet-stream',
        buffer: payload,
      })
    ).rejects.toThrow();

    const partialFiles = ctx.index.listFiles({ projectId: project.id }).items;
    expect(partialFiles).toHaveLength(1);
    expect(partialFiles[0].status).toBe('uploading');
    const ops = ctx.index.listOperations({ projectId: project.id }).items;
    const failedOp = ops.find((o) => o.operationType === 'file.upload')!;

    // Restore connectivity & resume upload with same fileId and operationId
    ctx.transport.simulateUnavailable = false;
    ctx.transport.uploadDocument = origUpload;
    let resumedUploads = 0;
    const origForResume = ctx.transport.uploadDocument.bind(ctx.transport);
    ctx.transport.uploadDocument = async (opts) => {
      resumedUploads += 1;
      return origForResume(opts);
    };

    const resumed = await ctx.engine.files.uploadFile({
      projectId: project.id,
      filename: 'large.bin',
      mimeType: 'application/octet-stream',
      buffer: payload,
      existingFileId: partialFiles[0].id,
      existingOperationId: failedOp.id,
    });

    // Total 4 chunks; parts 1 and 2 were already verified so only 2 remaining chunks uploaded
    expect(resumedUploads).toBe(2);
    expect(resumed.file.status).toBe('ready');
    const downloaded = await ctx.engine.files.downloadFile(project.id, resumed.file.id);
    expect(downloaded.buffer.equals(payload)).toBe(true);
  });

  it('Scenario C: reconciles telegram_confirmed operation when local indexing failed without duplicates', async () => {
    const ctx = createRecoveryEnv();
    const project = await ctx.engine.createProject({ id: 'crash-proj', name: 'Crash Test' });

    // Force local upsertRecordAndVersion to throw after Telegram accepted the message
    const origUpsert = ctx.index.upsertRecordAndVersion.bind(ctx.index);
    ctx.index.upsertRecordAndVersion = () => {
      throw new Error('Simulated SQLite disk error');
    };

    await expect(
      ctx.engine.createRecord({
        projectId: project.id,
        collection: 'items',
        recordId: 'item_99',
        data: { val: 'confirmed-in-telegram' },
      })
    ).rejects.toThrow(/Simulated SQLite/);

    // Restore SQLite handler and reconcile
    ctx.index.upsertRecordAndVersion = origUpsert;
    const pendingOps = ctx.index.listOperations({ status: 'reconciliation_required' }).items;
    expect(pendingOps).toHaveLength(1);

    const rec = await ctx.engine.reconcileIncompleteOperations();
    expect(rec.reconciled).toBe(1);
    expect(ctx.engine.getRecord(project.id, 'item_99').data).toEqual({ val: 'confirmed-in-telegram' });

    // Running sync afterwards must not create duplicate logical records
    await ctx.engine.runSync('full_reconciliation');
    const list = ctx.index.listRecords({ projectId: project.id, collection: 'items' });
    expect(list.total).toBe(1);
  });

  it('Scenario D & E: handles Telegram disconnection safely and reports corrupted records/files without accepting them', async () => {
    const ctx = createRecoveryEnv();
    const project = await ctx.engine.createProject({ id: 'corrupt-proj', name: 'Corrupt Test' });

    // Scenario D: disconnect
    ctx.transport.simulateUnavailable = true;
    await expect(
      ctx.engine.createRecord({
        projectId: project.id,
        collection: 'notes',
        data: { body: 'fail safely' },
      })
    ).rejects.toThrow(/unavailable/i);

    ctx.transport.simulateUnavailable = false;

    // Scenario E1: inject record envelope with invalid SHA-256 checksum
    ctx.transport.injectRawMessage(
      JSON.stringify({
        protocol: 'TELESTORE_V1',
        type: 'record',
        schema_version: 1,
        operation_id: 'op_corrupt',
        project_id: project.id,
        collection: 'notes',
        record_id: 'bad_rec',
        version: 1,
        created_at: new Date().toISOString(),
        payload_encoding: 'json',
        payload_sha256: '0'.repeat(64),
        payload: { tampered: true },
      })
    );

    const syncReport = await ctx.engine.runSync('incremental');
    expect(syncReport.malformedErrors.length).toBeGreaterThanOrEqual(1);
    expect(ctx.index.getRecord(project.id, 'bad_rec', true)).toBeNull();

    // Scenario E2: corrupt uploaded file chunk in Telegram and confirm download detects integrity error
    const uploaded = await ctx.engine.files.uploadFile({
      projectId: project.id,
      filename: 'integrity.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('original untampered bytes'),
    });
    const parts = ctx.index.listFileParts(uploaded.file.id);
    ctx.transport.corruptDocument(parts[0].telegramMessageId!, Buffer.from('corrupted bytes'));

    await expect(
      ctx.engine.files.downloadFile(project.id, uploaded.file.id)
    ).rejects.toThrow(/Checksum mismatch/);
  });
});
