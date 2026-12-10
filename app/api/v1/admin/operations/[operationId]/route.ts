import { NextRequest } from 'next/server';
import { TeleStoreError } from '@telestore/shared';
import { jsonSuccess, requireAdminAuth, withApiHandler } from '@/lib/api-helpers';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ operationId: string }> }
) {
  return withApiHandler(req, async (engine, requestId) => {
    requireAdminAuth(req);
    const { operationId } = await context.params;
    const op = engine.index.getOperation(operationId);
    if (!op) {
      throw new TeleStoreError('NOT_FOUND', `Operation ${operationId} not found`, 404, false);
    }
    return jsonSuccess(op, 200, requestId);
  });
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ operationId: string }> }
) {
  return withApiHandler(req, async (engine, requestId) => {
    requireAdminAuth(req);
    const { operationId } = await context.params;
    const updated = await engine.retryOperation(operationId);
    return jsonSuccess(updated, 200, requestId);
  });
}
