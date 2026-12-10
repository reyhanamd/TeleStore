import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { loadConfig } from '@telestore/shared';
import { DatabaseIndex } from '@telestore/database-index';
import { InMemoryTelegramTransport } from '@telestore/telegram-adapter';
import { TeleStoreEngine } from '@telestore/core';
import { createTeleStore } from '@telestore/client';
import { POST as recordsPost } from '@/app/api/v1/records/route';
import { GET as recordGet, PATCH as recordPatch, DELETE as recordDelete } from '@/app/api/v1/records/[recordId]/route';
import { GET as collectionRecordsGet } from '@/app/api/v1/collections/[collectionName]/records/route';
import { POST as filesPost } from '@/app/api/v1/files/route';
import { GET as fileContentGet } from '@/app/api/v1/files/[fileId]/content/route';

const cleanupDirs: string[] = [];

afterEach(() => {
  delete globalThis.__teleStoreEngineSingleton;
  while (cleanupDirs.length > 0) {
    fs.rmSync(cleanupDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Integration: @telestore/client SDK against Next.js Route Handlers', () => {
  it('performs full CRUD, pagination, and file upload/download through createTeleStore()', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'telestore-sdk-'));
    cleanupDirs.push(tempDir);
    const config = loadConfig({
      DATABASE_PATH: path.join(tempDir, 'sdk.sqlite'),
      BACKUP_DIR: path.join(tempDir, 'backups'),
      LOG_LEVEL: 'error',
    });
    const engine = new TeleStoreEngine({
      config,
      index: new DatabaseIndex(config.DATABASE_PATH),
      transport: new InMemoryTelegramTransport(),
    });
    globalThis.__teleStoreEngineSingleton = engine;

    const project = await engine.createProject({ id: 'web-a', name: 'Website A' });
    const issued = engine.createProjectApiKey({
      projectId: project.id,
      name: 'SDK Key',
      permissions: 'read_write',
    });

    const routeFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const parsed = new URL(url);
      const req = new NextRequest(url, {
        method: init?.method ?? 'GET',
        headers: init?.headers as Record<string, string>,
        body: init?.body as BodyInit | undefined,
      });

      if (parsed.pathname === '/v1/records' && req.method === 'POST') {
        return recordsPost(req);
      }
      const recMatch = /^\/v1\/records\/([^/]+)$/.exec(parsed.pathname);
      if (recMatch) {
        const params = Promise.resolve({ recordId: recMatch[1] });
        if (req.method === 'GET') return recordGet(req, { params });
        if (req.method === 'PATCH') return recordPatch(req, { params });
        if (req.method === 'DELETE') return recordDelete(req, { params });
      }
      const colMatch = /^\/v1\/collections\/([^/]+)\/records$/.exec(parsed.pathname);
      if (colMatch && req.method === 'GET') {
        return collectionRecordsGet(req, { params: Promise.resolve({ collectionName: colMatch[1] }) });
      }
      if (parsed.pathname === '/v1/files' && req.method === 'POST') {
        return filesPost(req);
      }
      const fileContentMatch = /^\/v1\/files\/([^/]+)\/content$/.exec(parsed.pathname);
      if (fileContentMatch && req.method === 'GET') {
        return fileContentGet(req, { params: Promise.resolve({ fileId: fileContentMatch[1] }) });
      }
      throw new Error(`Unhandled test route: ${req.method} ${parsed.pathname}`);
    };

    const db = createTeleStore({
      baseUrl: 'http://localhost:3000',
      apiKey: issued.rawKey,
      fetchImpl: routeFetch,
    });

    const inserted = await db.collection('articles').insert({
      title: 'SDK Article',
      description: 'Stored via @telestore/client',
    });
    expect(inserted.id).toMatch(/^rec_/);

    const fetched = await db.collection('articles').get(inserted.id);
    expect(fetched.data).toEqual({
      title: 'SDK Article',
      description: 'Stored via @telestore/client',
    });

    const updated = await db
      .collection('articles')
      .update(inserted.id, { title: 'Updated SDK Article' }, { expectedVersion: 1 });
    expect(updated.currentVersion).toBe(2);

    const list = await db.collection('articles').list({ limit: 20 });
    expect(list.total).toBe(1);

    const uploadedFile = await db.files.upload({
      filename: 'sdk-doc.txt',
      mimeType: 'text/plain',
      content: 'Hello from SDK file upload',
    });
    const downloadedBytes = await db.files.download(uploadedFile.id);
    expect(Buffer.from(downloadedBytes).toString('utf8')).toBe('Hello from SDK file upload');

    await db.collection('articles').delete(inserted.id);
    await expect(db.collection('articles').get(inserted.id)).rejects.toThrow(/not found/);
  });
});
