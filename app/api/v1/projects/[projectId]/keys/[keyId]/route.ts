import { NextRequest } from 'next/server';
import { jsonSuccess, requireAdminAuth, withApiHandler } from '@/lib/api-helpers';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ projectId: string; keyId: string }> }
) {
  return withApiHandler(req, async (engine, requestId) => {
    const auth = requireAdminAuth(req);
    const { projectId, keyId } = await context.params;
    const rotated = engine.rotateProjectApiKey(projectId, keyId, auth.actor);
    return jsonSuccess(rotated, 201, requestId);
  });
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ projectId: string; keyId: string }> }
) {
  return withApiHandler(req, async (engine, requestId) => {
    const auth = requireAdminAuth(req);
    const { projectId, keyId } = await context.params;
    engine.revokeProjectApiKey(projectId, keyId, auth.actor);
    return jsonSuccess({ revoked: true, keyId }, 200, requestId);
  });
}
