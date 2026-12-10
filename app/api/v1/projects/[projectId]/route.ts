import { NextRequest } from 'next/server';
import { z } from 'zod';
import { TeleStoreError } from '@telestore/shared';
import { jsonSuccess, requireAdminAuth, resolveApiAuth, withApiHandler } from '@/lib/api-helpers';

const PatchProjectSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  description: z.string().max(1000).optional(),
  status: z.enum(['active', 'disabled']).optional(),
});

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ projectId: string }> }
) {
  return withApiHandler(req, async (engine, requestId) => {
    const { projectId } = await context.params;
    resolveApiAuth(req, engine, 'read', projectId);
    const project = engine.index.getProject(projectId);
    if (!project || project.status === 'deleted') {
      throw new TeleStoreError('NOT_FOUND', `Project ${projectId} not found`, 404, false);
    }
    const collections = engine.index.listCollections(projectId, false);
    return jsonSuccess({ ...project, collections }, 200, requestId);
  });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ projectId: string }> }
) {
  return withApiHandler(req, async (engine, requestId) => {
    const auth = requireAdminAuth(req);
    const { projectId } = await context.params;
    const patch = PatchProjectSchema.parse(await req.json());
    const updated = await engine.updateProject(projectId, patch, auth.actor);
    return jsonSuccess(updated, 200, requestId);
  });
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ projectId: string }> }
) {
  return withApiHandler(req, async (engine, requestId) => {
    const auth = requireAdminAuth(req);
    const { projectId } = await context.params;
    await engine.deleteProject(projectId, auth.actor);
    return jsonSuccess({ deleted: true, projectId }, 200, requestId);
  });
}
