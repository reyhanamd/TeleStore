import { NextRequest } from 'next/server';
import { jsonSuccess, withApiHandler } from '@/lib/api-helpers';

export async function GET(req: NextRequest) {
  return withApiHandler(req, async (engine, requestId) => {
    const integrity = engine.index.checkIntegrity();
    const telegram = await engine.getTelegramStatus();
    return jsonSuccess(
      {
        status: integrity.ok ? 'ok' : 'degraded',
        service: 'TeleStore',
        schemaVersion: engine.index.getSchemaVersion(),
        sqliteIntegrity: integrity.result,
        telegram: {
          configured: telegram.configured,
          connected: telegram.connected,
          mode: telegram.mode,
        },
        timestamp: new Date().toISOString(),
      },
      200,
      requestId
    );
  });
}
