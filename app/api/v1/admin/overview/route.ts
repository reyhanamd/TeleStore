import { NextRequest } from 'next/server';
import { jsonSuccess, requireAdminAuth, withApiHandler } from '@/lib/api-helpers';

export async function GET(req: NextRequest) {
  return withApiHandler(req, async (engine, requestId) => {
    requireAdminAuth(req);
    const telegram = await engine.getTelegramStatus();
    const storage = engine.getStorageHealth();
    const backups = engine.listBackups();
    const snapshots = engine.index.listSnapshots(5);
    const recentActivity = engine.index.listAuditLogs(15);

    return jsonSuccess(
      {
        telegram,
        storage,
        lastVerifiedBackup: backups[0] ?? null,
        latestSnapshot: snapshots[0] ?? null,
        recentActivity,
      },
      200,
      requestId
    );
  });
}
