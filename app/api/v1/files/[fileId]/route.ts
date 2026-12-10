import { NextRequest } from 'next/server';
import { z } from 'zod';
import { TeleStoreError } from '@telestore/shared';
import { jsonSuccess, requireTargetProjectId, resolveApiAuth, withApiHandler } from '@/lib/api-helpers';

const RenameFileSchema = z.object({
  projectId: z.string().optional(),
  filename: z.string().min(1).max(255),
});

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ fileId: string }> }
) {
  return withApiHandler(req, async (engine, requestId) => {
    const { fileId } = await context.params;
    const auth = resolveApiAuth(req, engine, 'read');
    const projectId = requireTargetProjectId(auth, undefined, req);
    const file = engine.index.getFile(projectId, fileId);
    if (!file) {
      throw new TeleStoreError('NOT_FOUND', `File ${fileId} not found`, 404, false);
    }
    const parts = engine.index.listFileParts(fileId);
    return jsonSuccess({ file, parts }, 200, requestId);
  });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ fileId: string }> }
) {
  return withApiHandler(req, async (engine, requestId) => {
    const { fileId } = await context.params;
    const body = RenameFileSchema.parse(await req.json());
    const auth = resolveApiAuth(req, engine, 'write', body.projectId);
    const projectId = requireTargetProjectId(auth, body.projectId, req);
    const updated = await engine.files.renameFile(projectId, fileId, body.filename);
    engine.recordAudit(auth.actor, projectId, 'file.renamed', 'file', fileId, body.filename);
    return jsonSuccess(updated, 200, requestId);
  });
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ fileId: string }> }
) {
  return withApiHandler(req, async (engine, requestId) => {
    const { fileId } = await context.params;
    const auth = resolveApiAuth(req, engine, 'write');
    const projectId = requireTargetProjectId(auth, undefined, req);
    await engine.files.deleteFile(projectId, fileId);
    engine.recordAudit(auth.actor, projectId, 'file.deleted', 'file', fileId);
    return jsonSuccess({ deleted: true, fileId }, 200, requestId);
  });
}
