import { NextRequest } from 'next/server';
import { z } from 'zod';
import { jsonSuccess, requireAdminAuth, withApiHandler } from '@/lib/api-helpers';

const SettingsPatchSchema = z.object({
  maxRecordBytes: z.number().int().min(1024).max(16777216).optional(),
  maxUploadBytes: z.number().int().min(1024).max(2147483648).optional(),
  fileChunkBytes: z.number().int().min(1024).max(52428800).optional(),
  maxConcurrentUploads: z.number().int().min(1).max(10).optional(),
  rateLimitMax: z.number().int().min(1).max(100000).optional(),
  rateLimitWindowMs: z.number().int().min(1000).max(3600000).optional(),
  syncIntervalSeconds: z.number().int().min(10).max(86400).optional(),
  backupIncludeFiles: z.boolean().optional(),
  logLevel: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).optional(),
  allowedMimeTypes: z.array(z.string().min(1)).optional(),
});

export async function GET(req: NextRequest) {
  return withApiHandler(req, async (engine, requestId) => {
    requireAdminAuth(req);
    return jsonSuccess(engine.getSettings(), 200, requestId);
  });
}

export async function PATCH(req: NextRequest) {
  return withApiHandler(req, async (engine, requestId) => {
    const auth = requireAdminAuth(req);
    const patch = SettingsPatchSchema.parse(await req.json());
    const updated = engine.updateSettings(patch, auth.actor);
    return jsonSuccess(updated, 200, requestId);
  });
}
