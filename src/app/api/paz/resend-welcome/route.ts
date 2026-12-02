import { NextRequest } from 'next/server';
import {
  ApiError,
  getClientIp,
  handleRouteError,
  jsonOk,
  readJsonBody,
} from '@/server/http/api';
import { checkRateLimit } from '@/server/http/rateLimit';
import { verifyPazDirectEntryToken, signPazDirectEntryToken } from '@/server/auth/pazDirectEntry';
import { loadSessionFromRequest } from '@/server/auth/sessions';
import { findPazPaymentIntentByReference } from '@/server/domain/paz';
import { sendPazWelcomeEmail } from '@/server/email/mailer';
import { appUrl } from '@/server/config';
import { prepare } from '@/server/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const clientIp = getClientIp(request);
    const limit = checkRateLimit('paz-resend-welcome', clientIp, 10, 900);
    if (!limit.allowed) {
      throw new ApiError(429, 'RATE_LIMITED', 'Demasiados intentos. Espera unos minutos.');
    }

    const body = await readJsonBody<{
      reference?: unknown;
      directEntryToken?: unknown;
    }>(request, 8 * 1024);

    const reference = typeof body.reference === 'string' ? body.reference.trim() : '';
    const token = typeof body.directEntryToken === 'string' ? body.directEntryToken.trim() : '';

    let userId: string | null = null;
    const session = loadSessionFromRequest(request);
    if (session) {
      userId = session.user.id;
    } else if (token) {
      const verified = verifyPazDirectEntryToken(token);
      if (verified) userId = verified.userId;
    }

    if (!userId || !reference) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Falta el código de inscripción o la sesión.');
    }

    const intent = findPazPaymentIntentByReference(reference);
    if (!intent || intent.user_id !== userId || intent.status !== 'approved') {
      throw new ApiError(404, 'INTENT_NOT_FOUND', 'No se encontró una inscripción aprobada.');
    }

    const userRow = prepare('SELECT id, email, display_name FROM users WHERE id = ?').get(
      userId
    ) as { id: string; email: string; display_name: string } | undefined;
    if (!userRow) {
      throw new ApiError(404, 'USER_NOT_FOUND', 'Usuario no encontrado.');
    }

    const baseUrl = appUrl(request);
    const entryToken = signPazDirectEntryToken(userRow.id);
    const directEntryUrl = `${baseUrl}/api/paz/direct-entry?token=${encodeURIComponent(entryToken)}`;

    const mailResult = await sendPazWelcomeEmail({
      to: userRow.email,
      name: intent.buyer_name || userRow.display_name,
      reference: intent.reference,
      amountUsd: `USD ${(intent.amount_cents / 100).toFixed(2)}`,
      directEntryUrl,
      temporaryPassword: null,
      loginUrl: `${baseUrl}/login`,
    });

    if (!mailResult.sent) {
      throw new ApiError(
        502,
        'EMAIL_SEND_FAILED',
        mailResult.skipped === 'not_configured'
          ? 'El servicio de correo (RESEND_API_KEY / EMAIL_FROM) aún no está configurado en el servidor.'
          : `Resend rechazó el envío (${mailResult.detail || 'verifica EMAIL_FROM y dominio verificado'}).`
      );
    }

    return jsonOk({ sent: true, to: userRow.email });
  } catch (error) {
    return handleRouteError(error);
  }
}
