import { NextRequest } from 'next/server';
import { z } from 'zod';
import { jsonSuccess, requireAdminAuth, withApiHandler } from '@/lib/api-helpers';

const SyncRequestSchema = z.object({
  mode: z.enum(['incremental', 'full_reconciliation', 'complete_rebuild']).default('incremental'),
});

export async function GET(req: NextRequest) {
  return withApiHandler(req, async (engine, requestId) => {
    requireAdminAuth(req);
    return jsonSuccess(engine.index.getSyncState(), 200, requestId);
  });
}

export async function POST(req: NextRequest) {
  return withApiHandler(req, async (engine, requestId) => {
    const auth = requireAdminAuth(req);
    const body = SyncRequestSchema.parse(await req.json().catch(() => ({})));
    const result = await engine.runSync(body.mode, auth.actor);
    return jsonSuccess(result, 200, requestId);
  });
}
