import path from 'node:path';
import { NextRequest } from 'next/server';
import { z } from 'zod';
import { jsonSuccess, requireAdminAuth, withApiHandler } from '@/lib/api-helpers';

const BackupActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('create'),
    projectId: z.string().optional(),
    includeFiles: z.boolean().optional(),
  }),
  z.object({
    action: z.literal('verify'),
    backupId: z.string().min(1),
  }),
  z.object({
    action: z.literal('restore'),
    backupId: z.string().min(1),
    mode: z.enum(['new_project', 'missing_only', 'overwrite_project']),
    confirmOverwrite: z.boolean().optional(),
  }),
]);

export async function GET(req: NextRequest) {
  return withApiHandler(req, async (engine, requestId) => {
    requireAdminAuth(req);
    const backups = engine.listBackups();
    const snapshots = engine.index.listSnapshots(20);
    return jsonSuccess({ backups, snapshots }, 200, requestId);
  });
}

export async function POST(req: NextRequest) {
  return withApiHandler(req, async (engine, requestId) => {
    const auth = requireAdminAuth(req);
    const raw = await req.json().catch(() => ({ action: 'create' }));
    const parsed = BackupActionSchema.parse(raw.action ? raw : { action: 'create', ...raw });

    if (parsed.action === 'create') {
      const created = await engine.createBackup({
        projectId: parsed.projectId,
        includeFiles: parsed.includeFiles,
        actor: auth.actor,
      });
      return jsonSuccess(created, 201, requestId);
    }

    if (parsed.action === 'verify') {
      const safeName = path.basename(parsed.backupId);
      const archivePath = path.resolve(engine.config.BACKUP_DIR, `${safeName}.zip`);
      const report = await engine.verifyBackup(archivePath);
      return jsonSuccess(report, 200, requestId);
    }

    const report = await engine.restoreBackup({
      backupId: parsed.backupId,
      mode: parsed.mode,
      confirmOverwrite: parsed.confirmOverwrite,
      actor: auth.actor,
    });
    return jsonSuccess(report, 200, requestId);
  });
}
