import { NextRequest } from 'next/server';
import { OperationStatus } from '@telestore/shared';
import { jsonSuccess, requireAdminAuth, withApiHandler } from '@/lib/api-helpers';

export async function GET(req: NextRequest) {
  return withApiHandler(req, async (engine, requestId) => {
    requireAdminAuth(req);
    const sp = req.nextUrl.searchParams;
    const projectId = sp.get('projectId') ?? undefined;
    const status = (sp.get('status') as OperationStatus | null) ?? undefined;
    const limit = sp.get('limit') ? Number(sp.get('limit')) : 50;
    const offset = sp.get('offset') ? Number(sp.get('offset')) : 0;
    const result = engine.index.listOperations({ projectId, status, limit, offset });
    return jsonSuccess({ ...result, limit, offset }, 200, requestId);
  });
}
