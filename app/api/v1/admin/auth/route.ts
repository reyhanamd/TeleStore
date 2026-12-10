import { NextRequest } from 'next/server';
import { z } from 'zod';
import { TeleStoreError } from '@telestore/shared';
import { createAdminToken, verifyAdminToken } from '@telestore/security';
import { extractBearerToken, jsonSuccess, withApiHandler } from '@/lib/api-helpers';

const AuthActionSchema = z.object({
  action: z.enum(['claim', 'login']),
  passcode: z.string().min(1),
});

export async function GET(req: NextRequest) {
  return withApiHandler(req, async (engine, requestId) => {
    const state = engine.getAdminAuthState();
    const token = extractBearerToken(req);
    const secret = engine.getOrCreateAdminSigningSecret();
    const authenticated = Boolean(token && verifyAdminToken(token, secret));
    return jsonSuccess(
      {
        requiresSetup: state.requiresSetup,
        configuredViaEnv: state.configuredViaEnv,
        authenticated,
      },
      200,
      requestId
    );
  });
}

export async function POST(req: NextRequest) {
  return withApiHandler(req, async (engine, requestId) => {
    const body = AuthActionSchema.parse(await req.json());
    const secret = engine.getOrCreateAdminSigningSecret();
    if (body.action === 'claim') {
      engine.claimAdminPasscode(body.passcode);
      const token = createAdminToken(undefined, secret);
      return jsonSuccess({ token, role: 'admin' }, 201, requestId);
    }

    const ok = engine.verifyAdminPasscode(body.passcode);
    if (!ok) {
      throw new TeleStoreError('UNAUTHORIZED', 'Invalid administrator passcode', 401, false);
    }
    const token = createAdminToken(undefined, secret);
    engine.recordAudit('admin', null, 'admin.login', 'admin', 'session');
    return jsonSuccess({ token, role: 'admin' }, 200, requestId);
  });
}
