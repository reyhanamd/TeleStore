import { NextRequest, NextResponse } from 'next/server';
import { jsonError, requireTargetProjectId, resolveApiAuth, withApiHandler } from '@/lib/api-helpers';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ fileId: string }> }
) {
  return withApiHandler(req, async (engine, requestId) => {
    try {
      const { fileId } = await context.params;
      const auth = resolveApiAuth(req, engine, 'read');
      const projectId = requireTargetProjectId(auth, undefined, req);
      const encryptionKey = req.headers.get('x-telestore-encryption-key') ?? undefined;
      const result = await engine.files.downloadFile(projectId, fileId, encryptionKey);

      const safeFilename = result.file.filename.replace(/["\r\n]/g, '_');
      return new NextResponse(new Uint8Array(result.buffer), {
        status: 200,
        headers: {
          'Content-Type': result.file.mimeType || 'application/octet-stream',
          'Content-Disposition': `attachment; filename="${safeFilename}"`,
          'Content-Length': String(result.buffer.length),
          'X-TeleStore-File-Sha256': result.file.sha256,
          'X-Request-Id': requestId,
        },
      });
    } catch (err) {
      return jsonError(err, requestId);
    }
  });
}
