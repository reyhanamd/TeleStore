import { NextRequest } from 'next/server';
import { jsonSuccess, requireAdminAuth, withApiHandler } from '@/lib/api-helpers';

export async function GET(req: NextRequest) {
  return withApiHandler(req, async (engine, requestId) => {
    requireAdminAuth(req);
    return jsonSuccess(engine.getStorageHealth(), 200, requestId);
  });
}
