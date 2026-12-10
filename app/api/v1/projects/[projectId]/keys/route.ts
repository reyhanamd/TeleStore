import { NextRequest } from 'next/server';
import { z } from 'zod';
import { jsonSuccess, requireAdminAuth, withApiHandler } from '@/lib/api-helpers';

const CreateKeySchema = z.object({
  name: z.string().min(1).max(100),
  permissions: z.enum(['read', 'write', 'read_write']).default('read_write'),
  rateLimitMax: z.number().int().min(1).max(100000).optional(),
});

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ projectId: string }> }
) {
  return withApiHandler(req, async (engine, requestId) => {
    requireAdminAuth(req);
    const { projectId } = await context.params;
    return jsonSuccess(engine.index.listApiKeys(projectId), 200, requestId);
  });
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ projectId: string }> }
) {
  return withApiHandler(req, async (engine, requestId) => {
    const auth = requireAdminAuth(req);
    const { projectId } = await context.params;
    const body = CreateKeySchema.parse(await req.json());
    const created = engine.createProjectApiKey({
      projectId,
      name: body.name,
      permissions: body.permissions,
      rateLimitMax: body.rateLimitMax,
      actor: auth.actor,
    });
    return jsonSuccess(created, 201, requestId);
  });
}
