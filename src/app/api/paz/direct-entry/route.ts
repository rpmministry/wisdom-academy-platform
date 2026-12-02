import { NextRequest, NextResponse } from 'next/server';
import { verifyPazDirectEntryToken } from '@/server/auth/pazDirectEntry';
import { loadAuthUser } from '@/server/auth/authorization';
import {
  createSession,
  setSessionCookie,
} from '@/server/auth/sessions';
import { getClientIp } from '@/server/http/api';
import { sha256 } from '@/server/security/random';
import { PAZ_PROGRAM_SLUG } from '@/lib/paz-en-la-mesa/content';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Permite al estudiante ingresar en 1 clic al taller tras confirmar su pago.
 * Emite una respuesta 200 HTML con Set-Cookie + redirección inmediata en cliente
 * para garantizar que el navegador guarde la cookie wa_session antes de abrir el aula.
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

  const html = `<!doctype html>
<html lang="es">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="refresh" content="1;url=${targetPath}" />
    <title>Ingresando al taller...</title>
  </head>
  <body style="font-family:sans-serif;display:grid;place-items:center;min-height:100vh;background:#faf8f5;color:#2b2927">
    <p>Ingresando al taller <strong>Paz en la mesa</strong>…</p>
    <script>setTimeout(function(){window.location.replace(${JSON.stringify(targetPath)});},150);</script>
  </body>
</html>`;

  const response = new NextResponse(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });

  setSessionCookie(response, session.token);
  return response;
}
