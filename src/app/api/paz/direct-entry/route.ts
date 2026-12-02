import { NextRequest, NextResponse } from 'next/server';
import { verifyPazDirectEntryToken } from '@/server/auth/pazDirectEntry';
import { loadAuthUser } from '@/server/auth/authorization';
import { createSession, setSessionCookie } from '@/server/auth/sessions';
import { getClientIp } from '@/server/http/api';
import { sha256 } from '@/server/security/random';
import { PAZ_PROGRAM_SLUG } from '@/lib/paz-en-la-mesa/content';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Permite al estudiante ingresar en 1 clic al taller tras confirmar su pago
 * (desde la pantalla de confirmación o desde su correo de bienvenida).
 */
export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get('token') || '';
  const verified = verifyPazDirectEntryToken(token);
  const targetPath = `/cursos/${PAZ_PROGRAM_SLUG}`;

  if (!verified) {
    return NextResponse.redirect(
      new URL(`/login?next=${encodeURIComponent(targetPath)}`, request.url)
    );
  }

  const user = loadAuthUser(verified.userId);
  if (!user) {
    return NextResponse.redirect(
      new URL(`/login?next=${encodeURIComponent(targetPath)}`, request.url)
    );
  }

  const clientIp = getClientIp(request);
  const userAgent = request.headers.get('user-agent') || 'Browser';
  const session = createSession(user.id, {
    ipHash: clientIp ? sha256(clientIp) : null,
    uaHash: userAgent ? sha256(userAgent) : null,
  });

  const response = NextResponse.redirect(new URL(targetPath, request.url));
  setSessionCookie(response, session.token);
  return response;
}
