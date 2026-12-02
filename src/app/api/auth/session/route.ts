import { NextRequest, NextResponse } from 'next/server';
import { handleRouteError } from '@/server/http/api';
import { loadSessionFromRequest } from '@/server/auth/sessions';
import { serializeCurrentUser } from '@/server/auth/serialize';
import { googleClientId, paypalConfig } from '@/server/config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function isPaypalConfigured(): boolean {
  try {
    return paypalConfig().configured;
  } catch {
    return false;
  }
}

export async function GET(request: NextRequest) {
  try {
    const session = loadSessionFromRequest(request);
    if (!session) {
      return NextResponse.json(
        {
          ok: true,
          usuario: null,
          csrfToken: null,
          roles: [],
          permisos: [],
          googleClientId: googleClientId(),
          paypalConfigured: isPaypalConfigured(),
        },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }
    let serializedUser;
    try {
      serializedUser = serializeCurrentUser(session.user);
    } catch (err) {
      console.error('[api/auth/session] serializeCurrentUser fallback:', err);
      serializedUser = {
        id: session.user.id,
        usuario: session.user.username || session.user.email,
        correo: session.user.email,
        nombreCompleto: session.user.displayName,
        rol: 'STUDENT' as const,
        activo: session.user.status === 'active',
        perfilEstudiante: null,
        avatarUrl: null,
        matriculas: [],
        roles: session.user.roles,
        permisos: [...session.user.permissions],
        accesoContenidoGlobal: session.user.hasGlobalContentAccess,
        debeCambiarContrasena: session.user.mustChangePassword,
        correoVerificado: session.user.emailVerified,
      };
    }

    const payload = {
      ok: true,
      usuario: serializedUser,
      csrfToken: session.csrfToken,
      roles: session.user.roles,
      permisos: [...session.user.permissions],
      googleClientId: googleClientId(),
      paypalConfigured: isPaypalConfigured(),
    };

    const jsonBody = JSON.stringify(payload, (_key, value) =>
      typeof value === 'bigint' ? Number(value) : value
    );

    return new NextResponse(jsonBody, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    return handleRouteError(error);
  }
}


