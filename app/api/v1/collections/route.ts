import { NextRequest } from 'next/server';
import { z } from 'zod';
import { jsonSuccess, requireTargetProjectId, resolveApiAuth, withApiHandler } from '@/lib/api-helpers';

const CreateCollectionSchema = z.object({
  projectId: z.string().optional(),
  name: z.string().min(1).max(80).regex(/^[a-zA-Z0-9_-]+$/),
  description: z.string().max(500).optional(),
});

export async function GET(req: NextRequest) {
  return withApiHandler(req, async (engine, requestId) => {
    const auth = resolveApiAuth(req, engine, 'read');
    const targetProjectId =
      auth.role === 'project'
        ? auth.projectId!
        : req.nextUrl.searchParams.get('projectId') ?? undefined;
    const cols = engine.index.listCollections(targetProjectId, false);
    return jsonSuccess(cols, 200, requestId);
  });
}

export async function POST(req: NextRequest) {
  return withApiHandler(req, async (engine, requestId) => {
    const body = CreateCollectionSchema.parse(await req.json());
    const auth = resolveApiAuth(req, engine, 'write', body.projectId);
    const projectId = requireTargetProjectId(auth, body.projectId, req);
    const created = await engine.createCollection({
      projectId,
      name: body.name,
      description: body.description,
      actor: auth.actor,
    });
    return jsonSuccess(created, 201, requestId);
  });
}
