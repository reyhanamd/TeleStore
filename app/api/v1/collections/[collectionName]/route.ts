import { NextRequest } from 'next/server';
import { z } from 'zod';
import { TeleStoreError } from '@telestore/shared';
import { jsonSuccess, requireTargetProjectId, resolveApiAuth, withApiHandler } from '@/lib/api-helpers';

const RenameCollectionSchema = z.object({
  projectId: z.string().optional(),
  newName: z.string().min(1).max(80).regex(/^[a-zA-Z0-9_-]+$/),
});

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ collectionName: string }> }
) {
  return withApiHandler(req, async (engine, requestId) => {
    const { collectionName } = await context.params;
    const auth = resolveApiAuth(req, engine, 'read');
    const projectId = requireTargetProjectId(auth, undefined, req);
    const col = engine.index.getCollection(projectId, collectionName);
    if (!col || col.status !== 'active') {
      throw new TeleStoreError('NOT_FOUND', `Collection '${collectionName}' not found`, 404, false);
    }
    return jsonSuccess(col, 200, requestId);
  });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ collectionName: string }> }
) {
  return withApiHandler(req, async (engine, requestId) => {
    const { collectionName } = await context.params;
    const body = RenameCollectionSchema.parse(await req.json());
    const auth = resolveApiAuth(req, engine, 'write', body.projectId);
    const projectId = requireTargetProjectId(auth, body.projectId, req);
    const renamed = await engine.renameCollection(projectId, collectionName, body.newName, auth.actor);
    return jsonSuccess(renamed, 200, requestId);
  });
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ collectionName: string }> }
) {
  return withApiHandler(req, async (engine, requestId) => {
    const { collectionName } = await context.params;
    const auth = resolveApiAuth(req, engine, 'write');
    const projectId = requireTargetProjectId(auth, undefined, req);
    await engine.deleteCollection(projectId, collectionName, auth.actor);
    return jsonSuccess({ deleted: true, collectionName }, 200, requestId);
  });
}
