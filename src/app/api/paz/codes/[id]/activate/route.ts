import { NextRequest } from 'next/server';
import {
  handleRouteError,
  jsonOk,
  readJsonBody,
  requireSession,
} from '@/server/http/api';
import { activatePazAccessCodeByAdmin } from '@/server/domain/pazAccessCodes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = requireSession(request, { mutation: true, permission: 'orders.manage' });
    const { id } = await context.params;
    const body = await readJsonBody<{ fullName?: unknown }>(request).catch(
      () => ({ fullName: undefined })
    );
    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : undefined;
    const result = activatePazAccessCodeByAdmin(session.user, id, { fullName });
    return jsonOk({ result });
  } catch (error) {
    return handleRouteError(error);
  }
}
