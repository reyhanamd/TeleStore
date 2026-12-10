import { NextRequest } from 'next/server';
import { z } from 'zod';
import { TelegramWebAuthManager } from '@telestore/telegram-adapter';
import { jsonSuccess, requireAdminAuth, withApiHandler } from '@/lib/api-helpers';

const TelegramAuthActionSchema = z.discriminatedUnion('step', [
  z.object({
    step: z.literal('send_code'),
    phoneNumber: z.string().min(6).max(32),
  }),
  z.object({
    step: z.literal('verify_code'),
    authSessionId: z.string().min(8).max(128),
    phoneCode: z.string().min(2).max(16),
  }),
  z.object({
    step: z.literal('verify_password'),
    authSessionId: z.string().min(8).max(128),
    password: z.string().min(1).max(256),
  }),
  z.object({
    step: z.literal('import_session'),
    sessionString: z.string().min(20).max(4096),
  }),
  z.object({
    step: z.literal('cancel'),
    authSessionId: z.string().min(8).max(128),
  }),
]);

export async function POST(req: NextRequest) {
  return withApiHandler(req, async (engine, requestId) => {
    const auth = requireAdminAuth(req);
    const body = TelegramAuthActionSchema.parse(await req.json());

    if (body.step === 'send_code') {
      const res = await engine.startTelegramWebLogin(body.phoneNumber);
      return jsonSuccess(res, 200, requestId);
    }

    if (body.step === 'verify_code') {
      const res = await engine.verifyTelegramWebCode(body.authSessionId, body.phoneCode, auth.actor);
      return jsonSuccess(res, 200, requestId);
    }

    if (body.step === 'verify_password') {
      const res = await engine.verifyTelegramWebPassword(
        body.authSessionId,
        body.password,
        auth.actor
      );
      return jsonSuccess(res, 200, requestId);
    }

    if (body.step === 'import_session') {
      const res = await engine.importTelegramSessionString(body.sessionString, auth.actor);
      return jsonSuccess(res, 200, requestId);
    }

    await TelegramWebAuthManager.cancelLogin(body.authSessionId);
    return jsonSuccess({ step: 'cancelled' }, 200, requestId);
  });
}
