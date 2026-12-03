import { NextRequest } from 'next/server';
import {
  handleRouteError,
  jsonOk,
  requireSession,
} from '@/server/http/api';
import { resetPazEnrollments } from '@/server/domain/paz';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const session = requireSession(request, { mutation: true, permission: 'orders.manage' });
    const summary = resetPazEnrollments(session.user);
    return jsonOk({ summary });
  } catch (error) {
    return handleRouteError(error);
  }
}
