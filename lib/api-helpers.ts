import { NextRequest, NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { ApiEnvelope, Project, TeleStoreError } from '@telestore/shared';
import { generateId, redactSensitiveText, verifyAdminToken } from '@telestore/security';
import { TeleStoreEngine, getTeleStoreEngine } from '@telestore/core';

export interface ResolvedAuth {
  role: 'admin' | 'project';
  projectId: string | null;
  project?: Project;
  actor: string;
}

export function extractBearerToken(req: NextRequest): string | null {
  const header = req.headers.get('authorization');
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

export function requireAdminAuth(req: NextRequest, engineOverride?: TeleStoreEngine): ResolvedAuth {
  const token = extractBearerToken(req);
  if (!token) {
    throw new TeleStoreError('UNAUTHORIZED', 'Administrative authorization required', 401, false);
  }
  if (token.startsWith('ts_live_')) {
    throw new TeleStoreError(
      'FORBIDDEN',
      'Project API keys cannot access administrative endpoints',
      403,
      false
    );
  }
  const secret = (engineOverride ?? getTeleStoreEngine()).getOrCreateAdminSigningSecret();
  if (!verifyAdminToken(token, secret)) {
    throw new TeleStoreError('UNAUTHORIZED', 'Invalid or expired administrative token', 401, false);
  }
  const headerProj = req.headers.get('x-telestore-project-id') ?? req.nextUrl.searchParams.get('projectId');
  return {
    role: 'admin',
    projectId: headerProj ? headerProj.trim() : null,
    actor: 'admin',
  };
}

export function resolveApiAuth(
  req: NextRequest,
  engine: TeleStoreEngine,
  requiredScope: 'read' | 'write',
  explicitProjectId?: string | null
): ResolvedAuth {
  const token = extractBearerToken(req);
  if (!token) {
    throw new TeleStoreError('UNAUTHORIZED', 'Missing Authorization Bearer token', 401, false);
  }
  if (token.startsWith('ts_adm_')) {
    if (!verifyAdminToken(token, engine.getOrCreateAdminSigningSecret())) {
      throw new TeleStoreError('UNAUTHORIZED', 'Invalid or expired administrative token', 401, false);
    }
    const projId =
      explicitProjectId ??
      req.headers.get('x-telestore-project-id') ??
      req.nextUrl.searchParams.get('projectId');
    return {
      role: 'admin',
      projectId: projId ? projId.trim() : null,
      actor: 'admin',
    };
  }

  const ctx = engine.authenticateProjectKey(token, requiredScope);
  if (explicitProjectId && explicitProjectId !== ctx.project.id) {
    throw new TeleStoreError(
      'FORBIDDEN',
      'Project API key cannot access resources belonging to another project',
      403,
      false
    );
  }
  return {
    role: 'project',
    projectId: ctx.project.id,
    project: ctx.project,
    actor: `key:${ctx.apiKey.id}`,
  };
}

export function requireTargetProjectId(
  auth: ResolvedAuth,
  bodyProjectId?: string | null,
  req?: NextRequest
): string {
  if (auth.role === 'project') {
    if (bodyProjectId && bodyProjectId !== auth.projectId) {
      throw new TeleStoreError(
        'FORBIDDEN',
        'Cross-project access denied for project-scoped API key',
        403,
        false
      );
    }
    return auth.projectId!;
  }
  const resolved =
    bodyProjectId ??
    auth.projectId ??
    req?.nextUrl.searchParams.get('projectId') ??
    req?.headers.get('x-telestore-project-id');
  if (!resolved) {
    throw new TeleStoreError(
      'VALIDATION_ERROR',
      'projectId is required when authenticating with an administrative token',
      400,
      false
    );
  }
  return resolved.trim();
}

export function jsonSuccess<T>(data: T, status = 200, requestId?: string): NextResponse<ApiEnvelope<T>> {
  const reqId = requestId ?? generateId('req');
  return NextResponse.json(
    {
      success: true,
      request_id: reqId,
      data,
    },
    {
      status,
      headers: {
        'X-Request-Id': reqId,
      },
    }
  );
}

export function jsonError(err: unknown, requestId?: string): NextResponse<ApiEnvelope<never>> {
  const reqId = requestId ?? generateId('req');

  if (err instanceof TeleStoreError) {
    return NextResponse.json(
      {
        success: false,
        request_id: reqId,
        error: {
          code: err.code,
          message: redactSensitiveText(err.message),
          retryable: err.retryable,
          details: err.details,
        },
      },
      { status: err.statusCode, headers: { 'X-Request-Id': reqId } }
    );
  }

  if (err instanceof ZodError) {
    const details = err.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ');
    return NextResponse.json(
      {
        success: false,
        request_id: reqId,
        error: {
          code: 'VALIDATION_ERROR',
          message: `Request validation failed: ${details}`,
          retryable: false,
        },
      },
      { status: 400, headers: { 'X-Request-Id': reqId } }
    );
  }

  const rawMsg = err instanceof Error ? err.message : 'Unexpected server error';
  return NextResponse.json(
    {
      success: false,
      request_id: reqId,
      error: {
        code: 'INTERNAL_ERROR',
        message: redactSensitiveText(rawMsg),
        retryable: false,
      },
    },
    { status: 500, headers: { 'X-Request-Id': reqId } }
  );
}

export async function withApiHandler(
  req: NextRequest,
  handler: (engine: TeleStoreEngine, requestId: string) => Promise<NextResponse>
): Promise<NextResponse> {
  const requestId = req.headers.get('x-request-id') ?? generateId('req');
  try {
    const engine = getTeleStoreEngine();
    engine.reloadTelegramConfigFromDb();
    return await handler(engine, requestId);
  } catch (err) {
    return jsonError(err, requestId);
  }
}
