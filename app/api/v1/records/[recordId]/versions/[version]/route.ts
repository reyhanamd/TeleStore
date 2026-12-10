import { NextRequest } from 'next/server';
import { TeleStoreError } from '@telestore/shared';
import { jsonSuccess, requireTargetProjectId, resolveApiAuth, withApiHandler } from '@/lib/api-helpers';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ recordId: string; version: string }> }
) {
  return withApiHandler(req, async (engine, requestId) => {
    const { recordId, version } = await context.params;
    const versionNum = Number(version);
    if (!Number.isInteger(versionNum) || versionNum < 1) {
      throw new TeleStoreError('VALIDATION_ERROR', 'Version must be a positive integer', 400, false);
    }
    const auth = resolveApiAuth(req, engine, 'read');
    const projectId = requireTargetProjectId(auth, undefined, req);
    const found = engine.index.getRecordVersion(projectId, recordId, versionNum);
    if (!found) {
      throw new TeleStoreError('NOT_FOUND', `Record ${recordId} version ${versionNum} not found`, 404, false);
    }
    return jsonSuccess(found, 200, requestId);
  });
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ recordId: string; version: string }> }
) {
  return withApiHandler(req, async (engine, requestId) => {
    const { recordId, version } = await context.params;
    const versionNum = Number(version);
    if (!Number.isInteger(versionNum) || versionNum < 1) {
      throw new TeleStoreError('VALIDATION_ERROR', 'Version must be a positive integer', 400, false);
    }
    const auth = resolveApiAuth(req, engine, 'write');
    const projectId = requireTargetProjectId(auth, undefined, req);
    const restored = await engine.restoreRecordVersion(projectId, recordId, versionNum, auth.actor);
    return jsonSuccess(restored, 200, requestId);
  });
}
