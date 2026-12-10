import { NextRequest } from 'next/server';
import { z } from 'zod';
import { jsonSuccess, requireAdminAuth, resolveApiAuth, withApiHandler } from '@/lib/api-helpers';

const CreateProjectSchema = z.object({
  id: z.string().min(2).max(64).regex(/^[a-zA-Z0-9_-]+$/).optional(),
  name: z.string().min(1).max(120),
  description: z.string().max(1000).optional(),
});

export async function GET(req: NextRequest) {
  return withApiHandler(req, async (engine, requestId) => {
    const auth = resolveApiAuth(req, engine, 'read');
    if (auth.role === 'project') {
      const p = engine.index.getProject(auth.projectId!);
      return jsonSuccess(p ? [p] : [], 200, requestId);
    }
    const includeDeleted = req.nextUrl.searchParams.get('includeDeleted') === 'true';
    return jsonSuccess(engine.index.listProjects(includeDeleted), 200, requestId);
  });
}

export async function POST(req: NextRequest) {
  return withApiHandler(req, async (engine, requestId) => {
    const auth = requireAdminAuth(req);
    const body = CreateProjectSchema.parse(await req.json());
    const project = await engine.createProject({ ...body, actor: auth.actor });
    return jsonSuccess(project, 201, requestId);
  });
}
