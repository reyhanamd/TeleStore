import fs from 'node:fs';
import path from 'node:path';
import { NextRequest, NextResponse } from 'next/server';
import { TeleStoreError } from '@telestore/shared';
import { jsonError, requireAdminAuth, withApiHandler } from '@/lib/api-helpers';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ backupId: string }> }
) {
  return withApiHandler(req, async (engine, requestId) => {
    try {
      requireAdminAuth(req);
      const { backupId } = await context.params;
      const safeName = path.basename(backupId).replace(/\.zip$/, '');
      const backupDir = path.resolve(engine.config.BACKUP_DIR);
      const filePath = path.resolve(backupDir, `${safeName}.zip`);
      if (!filePath.startsWith(backupDir + path.sep) || !fs.existsSync(filePath)) {
        throw new TeleStoreError('NOT_FOUND', 'Backup archive not found', 404, false);
      }
      const buffer = fs.readFileSync(filePath);
      return new NextResponse(buffer, {
        status: 200,
        headers: {
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="${safeName}.zip"`,
          'Content-Length': String(buffer.length),
          'X-Request-Id': requestId,
        },
      });
    } catch (err) {
      return jsonError(err, requestId);
    }
  });
}
