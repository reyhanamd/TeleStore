import { NextRequest } from 'next/server';
import { jsonSuccess, requireAdminAuth, withApiHandler } from '@/lib/api-helpers';

export async function POST(req: NextRequest) {
  return withApiHandler(req, async (engine, requestId) => {
    const auth = requireAdminAuth(req);
    const result = await engine.runSync('complete_rebuild', auth.actor);
    return jsonSuccess(result, 200, requestId);
  });
}
