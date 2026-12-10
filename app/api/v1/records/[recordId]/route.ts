import { NextRequest } from 'next/server';
import { z } from 'zod';
import { jsonSuccess, requireAdminAuth, requireTargetProjectId, resolveApiAuth, withApiHandler } from '@/lib/api-helpers';

const PatchRecordSchema = z.object({
  projectId: z.string().optional(),
  data: z.record(z.string(), z.unknown()),
  expectedVersion: z.number().int().min(1).optional(),
  encrypt: z.boolean().optional(),
  encryptionKey: z.string().min(8).optional(),
});

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ recordId: string }> }
) {
  return withApiHandler(req, async (engine, requestId) => {
    const { recordId } = await context.params;
    const auth = resolveApiAuth(req, engine, 'read');
    const projectId = requireTargetProjectId(auth, undefined, req);
    const encKey = req.headers.get('x-telestore-encryption-key') ?? undefined;
    const rec = engine.getRecord(projectId, recordId, encKey);
    return jsonSuccess(rec, 200, requestId);
  });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ recordId: string }> }
) {
  return withApiHandler(req, async (engine, requestId) => {
    const { recordId } = await context.params;
    const body = PatchRecordSchema.parse(await req.json());
    const auth = resolveApiAuth(req, engine, 'write', body.projectId);
    const projectId = requireTargetProjectId(auth, body.projectId, req);
    const idempotencyKey = req.headers.get('idempotency-key') ?? undefined;

    const updated = await engine.updateRecord({
      projectId,
      recordId,
      data: body.data,
      expectedVersion: body.expectedVersion,
      idempotencyKey,
      encrypt: body.encrypt,
      encryptionKey: body.encryptionKey,
      actor: auth.actor,
    });
    return jsonSuccess(updated, 200, requestId);
  });
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ recordId: string }> }
) {
  return withApiHandler(req, async (engine, requestId) => {
    const { recordId } = await context.params;
    const purge = req.nextUrl.searchParams.get('purge') === 'true';
    const confirm = req.nextUrl.searchParams.get('confirm') === 'true';

    if (purge) {
      const auth = requireAdminAuth(req);
      const projectId = requireTargetProjectId(auth, undefined, req);
      await engine.purgeRecord(projectId, recordId, confirm, auth.actor);
      return jsonSuccess({ purged: true, recordId }, 200, requestId);
    }

    const auth = resolveApiAuth(req, engine, 'write');
    const projectId = requireTargetProjectId(auth, undefined, req);
    await engine.deleteRecord(projectId, recordId, auth.actor);
    return jsonSuccess({ deleted: true, recordId }, 200, requestId);
  });
}
