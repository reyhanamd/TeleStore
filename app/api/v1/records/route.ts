import { NextRequest } from 'next/server';
import { z } from 'zod';
import { jsonSuccess, requireTargetProjectId, resolveApiAuth, withApiHandler } from '@/lib/api-helpers';

const CreateRecordSchema = z.object({
  projectId: z.string().optional(),
  collection: z.string().min(1).max(80).regex(/^[a-zA-Z0-9_-]+$/),
  recordId: z.string().min(1).max(120).regex(/^[a-zA-Z0-9_-]+$/).optional(),
  data: z.record(z.string(), z.unknown()),
  encrypt: z.boolean().optional(),
  encryptionKey: z.string().min(8).optional(),
});

export async function GET(req: NextRequest) {
  return withApiHandler(req, async (engine, requestId) => {
    const auth = resolveApiAuth(req, engine, 'read');
    const sp = req.nextUrl.searchParams;
    const projectId =
      auth.role === 'project' ? auth.projectId! : sp.get('projectId') ?? undefined;
    const collection = sp.get('collection') ?? undefined;
    const search = sp.get('search') ?? undefined;
    const limit = sp.get('limit') ? Number(sp.get('limit')) : 50;
    const offset = sp.get('offset') ? Number(sp.get('offset')) : 0;
    const sortBy = (sp.get('sortBy') as 'created_at' | 'updated_at' | 'id' | null) ?? 'updated_at';
    const sortOrder = (sp.get('sortOrder') as 'asc' | 'desc' | null) ?? 'desc';
    const result = engine.index.listRecords({
      projectId,
      collection,
      search,
      limit,
      offset,
      sortBy,
      sortOrder,
    });
    return jsonSuccess({ ...result, limit, offset }, 200, requestId);
  });
}

export async function POST(req: NextRequest) {
  return withApiHandler(req, async (engine, requestId) => {
    const body = CreateRecordSchema.parse(await req.json());
    const auth = resolveApiAuth(req, engine, 'write', body.projectId);
    const projectId = requireTargetProjectId(auth, body.projectId, req);
    const idempotencyKey = req.headers.get('idempotency-key') ?? undefined;

    const created = await engine.createRecord({
      projectId,
      collection: body.collection,
      recordId: body.recordId,
      data: body.data,
      idempotencyKey,
      encrypt: body.encrypt,
      encryptionKey: body.encryptionKey,
      actor: auth.actor,
    });
    return jsonSuccess(created, 201, requestId);
  });
}
