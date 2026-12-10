import { NextRequest } from 'next/server';
import { z } from 'zod';
import { jsonSuccess, requireAdminAuth, withApiHandler } from '@/lib/api-helpers';

const ActionSchema = z.object({
  action: z.enum(['connect', 'verify', 'disconnect']),
});

export async function GET(req: NextRequest) {
  return withApiHandler(req, async (engine, requestId) => {
    requireAdminAuth(req);
    const status = await engine.getTelegramStatus();
    return jsonSuccess(status, 200, requestId);
  });
}

export async function POST(req: NextRequest) {
  return withApiHandler(req, async (engine, requestId) => {
    requireAdminAuth(req);
    const { action } = ActionSchema.parse(await req.json());
    if (action === 'connect') {
      await engine.transport.connect();
    } else if (action === 'verify') {
      await engine.transport.verifyChannelAccess();
    } else if (action === 'disconnect') {
      await engine.transport.disconnect();
    }
    const status = await engine.getTelegramStatus();
    return jsonSuccess(status, 200, requestId);
  });
}
