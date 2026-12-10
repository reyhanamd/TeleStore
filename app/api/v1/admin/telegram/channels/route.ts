import { NextRequest } from 'next/server';
import { jsonSuccess, requireAdminAuth, withApiHandler } from '@/lib/api-helpers';

export async function GET(req: NextRequest) {
  return withApiHandler(req, async (engine, requestId) => {
    requireAdminAuth(req);
    const channels = await engine.listTelegramChannels();
    return jsonSuccess({ channels }, 200, requestId);
  });
}
