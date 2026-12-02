import crypto from 'node:crypto';
import { prepare } from '../db';
import { nowIso } from '../db/sqlite';
import { hashPassword } from './passwords';

const SAFE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const DEFAULT_TTL_SECONDS = 72 * 3600;

function signingSecret(): string {
  return (
    process.env.SESSION_SECRET ||
    process.env.CODE_HASH_PEPPER ||
    'wisdom-paz-direct-entry-2026'
  );
}

function generateReadablePassword(): string {
  const bytes = crypto.randomBytes(8);
  let part1 = '';
  let part2 = '';
  for (let i = 0; i < 4; i += 1) {
    part1 += SAFE_ALPHABET[bytes[i] % SAFE_ALPHABET.length];
    part2 += SAFE_ALPHABET[bytes[i + 4] % SAFE_ALPHABET.length];
  }
  return `Paz-${part1}-${part2}`;
}

/**
 * Genera un token HMAC-SHA256 firmado de acceso directo al taller para
 * entregar al alumno inmediatamente tras confirmar su pago.
 */
export function signPazDirectEntryToken(
  userId: string,
  ttlSeconds: number = DEFAULT_TTL_SECONDS
): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = Buffer.from(
    JSON.stringify({ uid: userId, exp, p: 'paz_direct_entry' }),
    'utf8'
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', signingSecret())
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

/**
 * Verifica la firma y vigencia de un token de acceso directo al taller.
 */
export function verifyPazDirectEntryToken(token: string): { userId: string } | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  if (!payload || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', signingSecret())
    .update(payload)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      uid?: unknown;
      exp?: unknown;
      p?: unknown;
    };
    if (
      parsed.p !== 'paz_direct_entry' ||
      typeof parsed.uid !== 'string' ||
      !parsed.uid ||
      typeof parsed.exp !== 'number'
    ) {
      return null;
    }
    if (Math.floor(Date.now() / 1000) > parsed.exp) {
      return null;
    }
    return { userId: parsed.uid };
  } catch {
    return null;
  }
}

/**
 * Si la cuenta fue creada automáticamente durante el checkout sin contraseña,
 * genera y guarda una contraseña temporal legible y marca el correo como verificado.
 */
export async function ensurePazUserCredentials(
  userId: string
): Promise<{ temporaryPassword: string | null }> {
  const row = prepare('SELECT id, password_hash, email_verified FROM users WHERE id = ?').get(
    userId
  ) as { id: string; password_hash: string | null; email_verified: number } | undefined;
  if (!row) {
    return { temporaryPassword: null };
  }

  const now = nowIso();
  if (!row.password_hash) {
    const temporaryPassword = generateReadablePassword();
    const passwordHash = await hashPassword(temporaryPassword);
    prepare(
      'UPDATE users SET password_hash = ?, email_verified = 1, updated_at = ? WHERE id = ?'
    ).run(passwordHash, now, userId);
    return { temporaryPassword };
  }

  if (!row.email_verified) {
    prepare('UPDATE users SET email_verified = 1, updated_at = ? WHERE id = ?').run(now, userId);
  }
  return { temporaryPassword: null };
}
