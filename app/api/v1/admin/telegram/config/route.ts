import { NextRequest } from 'next/server';
import { z } from 'zod';
import { jsonSuccess, requireAdminAuth, withApiHandler } from '@/lib/api-helpers';

const SaveTelegramConfigSchema = z.object({
  apiId: z.union([z.number(), z.string(), z.null()]).optional(),
  apiHash: z.string().max(256).optional().nullable(),
  channelId: z.string().max(128).optional().nullable(),
  encryptionKey: z.string().max(512).optional().nullable(),
});

export async function GET(req: NextRequest) {
  return withApiHandler(req, async (engine, requestId) => {
    requireAdminAuth(req);
    const config = engine.getTelegramConfigSummary();
    return jsonSuccess(config, 200, requestId);
  });
}

export async function POST(req: NextRequest) {
  return withApiHandler(req, async (engine, requestId) => {
    const auth = requireAdminAuth(req);
    const body = SaveTelegramConfigSchema.parse(await req.json());
    const config = engine.saveTelegramConfig(body, auth.actor);
    const status = await engine.getTelegramStatus();
    return jsonSuccess({ config, status }, 200, requestId);
  });
}

export async function DELETE(req: NextRequest) {
  return withApiHandler(req, async (engine, requestId) => {
    const auth = requireAdminAuth(req);
    const config = engine.clearTelegramConfig(auth.actor);
    const status = await engine.getTelegramStatus();
    return jsonSuccess({ config, status }, 200, requestId);
  });
}
