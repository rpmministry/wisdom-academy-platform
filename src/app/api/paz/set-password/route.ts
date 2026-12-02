import { NextRequest } from 'next/server';
import {
  ApiError,
  getClientIp,
  handleRouteError,
  jsonOk,
  readJsonBody,
} from '@/server/http/api';
import { checkRateLimit } from '@/server/http/rateLimit';
import { createSession, loadSessionFromRequest, setSessionCookie } from '@/server/auth/sessions';
import { verifyPazDirectEntryToken } from '@/server/auth/pazDirectEntry';
import { hashPassword, validatePasswordStrength } from '@/server/auth/passwords';
import { prepare } from '@/server/db';
import { nowIso } from '@/server/db/sqlite';
import { sha256 } from '@/server/security/random';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Permite al alumno recién inscrito personalizar su contraseña directamente
 * desde la página de confirmación de pago.
 */
export async function POST(request: NextRequest) {
  try {
    const clientIp = getClientIp(request);
    const limit = checkRateLimit('paz-set-password', clientIp, 15, 900);
    if (!limit.allowed) {
      throw new ApiError(429, 'RATE_LIMITED', 'Demasiados intentos. Espera unos minutos.');
    }

    const body = await readJsonBody<{
      password?: unknown;
      directEntryToken?: unknown;
    }>(request, 8 * 1024);

    const password = typeof body.password === 'string' ? body.password : '';
    const token = typeof body.directEntryToken === 'string' ? body.directEntryToken.trim() : '';

    let userId: string | null = null;
    const session = loadSessionFromRequest(request);
    if (session) {
      userId = session.user.id;
    } else if (token) {
      const verified = verifyPazDirectEntryToken(token);
      if (verified) userId = verified.userId;
    }

    if (!userId) {
      throw new ApiError(
        401,
        'UNAUTHORIZED',
        'No se pudo validar tu sesión para actualizar la contraseña.'
      );
    }

    const validation = validatePasswordStrength(password);
    if (!validation.ok) {
      throw new ApiError(400, 'WEAK_PASSWORD', validation.message || 'Contraseña no válida.');
    }

    const passwordHash = await hashPassword(password);
    prepare(
      'UPDATE users SET password_hash = ?, email_verified = 1, updated_at = ? WHERE id = ?'
    ).run(passwordHash, nowIso(), userId);

    const response = jsonOk({ updated: true });
    if (!session) {
      const userAgent = request.headers.get('user-agent') || 'Browser';
      const newSession = createSession(userId, {
        ipHash: clientIp ? sha256(clientIp) : null,
        uaHash: userAgent ? sha256(userAgent) : null,
      });
      setSessionCookie(response, newSession.token);
    }
    return response;
  } catch (error) {
    return handleRouteError(error);
  }
}
