import { NextRequest } from 'next/server';
import { jsonSuccess, requireTargetProjectId, resolveApiAuth, withApiHandler } from '@/lib/api-helpers';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ recordId: string }> }
) {
  return withApiHandler(req, async (engine, requestId) => {
    const { recordId } = await context.params;
    const auth = resolveApiAuth(req, engine, 'read');
    const projectId = requireTargetProjectId(auth, undefined, req);
    const versions = engine.index.listRecordVersions(projectId, recordId);
    return jsonSuccess(versions, 200, requestId);
  });
}
