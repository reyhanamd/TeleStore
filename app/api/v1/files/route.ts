import { NextRequest } from 'next/server';
import { z } from 'zod';
import { TeleStoreError } from '@telestore/shared';
import { jsonSuccess, requireTargetProjectId, resolveApiAuth, withApiHandler } from '@/lib/api-helpers';

const JsonUploadSchema = z.object({
  projectId: z.string().optional(),
  filename: z.string().min(1).max(255),
  mimeType: z.string().min(1).default('application/octet-stream'),
  contentBase64: z.string().min(1),
  encrypt: z.boolean().optional(),
  encryptionKey: z.string().min(8).optional(),
});

export async function GET(req: NextRequest) {
  return withApiHandler(req, async (engine, requestId) => {
    const auth = resolveApiAuth(req, engine, 'read');
    const sp = req.nextUrl.searchParams;
    const projectId =
      auth.role === 'project' ? auth.projectId! : sp.get('projectId') ?? undefined;
    const search = sp.get('search') ?? undefined;
    const limit = sp.get('limit') ? Number(sp.get('limit')) : 50;
    const offset = sp.get('offset') ? Number(sp.get('offset')) : 0;
    const result = engine.index.listFiles({ projectId, search, limit, offset });
    return jsonSuccess({ ...result, limit, offset }, 200, requestId);
  });
}

export async function POST(req: NextRequest) {
  return withApiHandler(req, async (engine, requestId) => {
    const contentType = req.headers.get('content-type') ?? '';
    const idempotencyKey = req.headers.get('idempotency-key') ?? undefined;

    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData();
      const fileField = formData.get('file');
      if (!fileField || !(fileField instanceof File)) {
        throw new TeleStoreError('VALIDATION_ERROR', 'Multipart field "file" is required', 400, false);
      }
      const explicitProjectId = formData.get('projectId')?.toString();
      const auth = resolveApiAuth(req, engine, 'write', explicitProjectId);
      const projectId = requireTargetProjectId(auth, explicitProjectId, req);
      const encrypt = formData.get('encrypt')?.toString() === 'true';
      const encryptionKey = formData.get('encryptionKey')?.toString();
      const buf = Buffer.from(await fileField.arrayBuffer());

      const uploaded = await engine.files.uploadFile({
        projectId,
        filename: fileField.name || 'upload.bin',
        mimeType: fileField.type || 'application/octet-stream',
        buffer: buf,
        idempotencyKey,
        encrypt,
        encryptionKey,
      });
      engine.recordAudit(auth.actor, projectId, 'file.uploaded', 'file', uploaded.file.id, uploaded.file.filename);
      return jsonSuccess(uploaded, 201, requestId);
    }

    const body = JsonUploadSchema.parse(await req.json());
    const auth = resolveApiAuth(req, engine, 'write', body.projectId);
    const projectId = requireTargetProjectId(auth, body.projectId, req);
    const buffer = Buffer.from(body.contentBase64, 'base64');

    const uploaded = await engine.files.uploadFile({
      projectId,
      filename: body.filename,
      mimeType: body.mimeType,
      buffer,
      idempotencyKey,
      encrypt: body.encrypt,
      encryptionKey: body.encryptionKey,
    });
    engine.recordAudit(auth.actor, projectId, 'file.uploaded', 'file', uploaded.file.id, uploaded.file.filename);
    return jsonSuccess(uploaded, 201, requestId);
  });
}
