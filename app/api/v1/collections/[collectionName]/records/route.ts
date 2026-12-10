import { NextRequest } from 'next/server';
import { jsonSuccess, requireTargetProjectId, resolveApiAuth, withApiHandler } from '@/lib/api-helpers';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ collectionName: string }> }
) {
  return withApiHandler(req, async (engine, requestId) => {
    const { collectionName } = await context.params;
    const auth = resolveApiAuth(req, engine, 'read');
    const projectId = requireTargetProjectId(auth, undefined, req);
    const sp = req.nextUrl.searchParams;
    const limit = sp.get('limit') ? Number(sp.get('limit')) : 20;
    const offset = sp.get('offset') ? Number(sp.get('offset')) : 0;
    const search = sp.get('search') ?? undefined;
    const sortBy = (sp.get('sortBy') as 'created_at' | 'updated_at' | 'id' | null) ?? 'updated_at';
    const sortOrder = (sp.get('sortOrder') as 'asc' | 'desc' | null) ?? 'desc';

    const result = engine.index.listRecords({
      projectId,
      collection: collectionName,
      limit,
      offset,
      search,
      sortBy,
      sortOrder,
    });
    return jsonSuccess({ ...result, limit, offset }, 200, requestId);
  });
}
