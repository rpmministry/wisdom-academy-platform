import { prepare, withTransaction } from '../db';
import { nowIso } from '../db/sqlite';
import type { AuthUser } from '../auth/authorization';
import { ApiError } from '../http/api';
import { writeAudit } from '../audit';
import { randomToken } from '../security/random';
import { grantEntitlement } from './access';
import { findUserByIdentifier, uniqueUsernameFromEmail } from './users';
import { ensureProgramProduct } from './courseCatalog';
import {
  assertProgramAccess,
  getProgramRowBySlug,
  type CourseProgramRow,
} from './coursePrograms';
import {
  PAZ_CHALLENGE_DAYS,
  PAZ_PROGRAM_SLUG,
  PAZ_PRICING,
} from '@/lib/paz-en-la-mesa/content';
import { pazPhaseAt } from '@/lib/paz-en-la-mesa/config';

export type PazPlan = 'presale' | 'official' | 'scholarship';
export type PazPaymentMethod = 'bank_transfer' | 'payphone';
export type PazPaymentStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export interface PazLeadInput {
  fullName: string;
  email?: string | null;
  phone?: string | null;
  city?: string | null;
  church?: string | null;
  householdSize?: number | null;
  whatsappOptIn?: boolean;
  consent?: boolean;
  source?: string | null;
  campaign?: string | null;
  metadata?: Record<string, unknown>;
}

export interface PazPaymentIntentInput {
  plan: PazPlan;
  method: PazPaymentMethod;
  buyerName?: string | null;
  buyerEmail?: string | null;
  buyerPhone?: string | null;
  city?: string | null;
  transferReference?: string | null;
  transferDate?: string | null;
  note?: string | null;
  consent?: boolean;
}

export interface PazPaymentIntentView {
  id: string;
  reference: string;
  userId: string;
  userEmail: string | null;
  plan: PazPlan;
  method: PazPaymentMethod;
  amountCents: number;
  currency: string;
  status: PazPaymentStatus;
  buyerName: string;
  buyerEmail: string;
  buyerPhone: string | null;
  transferReference: string | null;
  transferDate: string | null;
  note: string | null;
  paymentUrl: string | null;
  orderId: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  receiptFilename: string | null;
  receiptMime: string | null;
  hasReceipt: boolean;
  adminNotes: string | null;
  hasAccessCode?: boolean;
  accessCodeStatus?: string | null;
  hasActiveAccess?: boolean;
  createdAt: string;
  updatedAt: string;
}

interface PazPaymentIntentRow {
  id: string;
  reference: string;
  user_id: string;
  plan: PazPlan;
  method: PazPaymentMethod;
  amount_cents: number;
  currency: string;
  status: PazPaymentStatus;
  buyer_name: string;
  buyer_email: string;
  buyer_phone: string | null;
  transfer_reference: string | null;
  transfer_date: string | null;
  note: string | null;
  payment_url: string | null;
  order_id: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  receipt_filename?: string | null;
  receipt_mime?: string | null;
  receipt_path?: string | null;
  admin_notes?: string | null;
  created_at: string;
  updated_at: string;
}

interface PazPaymentIntentAdminRow extends PazPaymentIntentRow {
  user_email: string | null;
  access_code_status?: string | null;
  has_active_access?: number;
}

interface PazChallengeRow {
  day: number;
  completed: number;
  note: string | null;
  completed_at: string | null;
  updated_at: string;
}

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

function normalizeEmail(value: unknown): string | null {
  const email = cleanText(value, 200);
  if (!email) return null;
  const normalized = email.toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized) ? normalized : null;
}

function normalizePhone(value: unknown): string | null {
  const phone = cleanText(value, 40);
  if (!phone) return null;
  const digits = phone.replace(/[^\d+]/g, '');
  return digits.length >= 7 ? digits.slice(0, 20) : null;
}

function toPaymentView(row: PazPaymentIntentRow | PazPaymentIntentAdminRow): PazPaymentIntentView {
  return {
    id: row.id,
    reference: row.reference,
    userId: row.user_id,
    userEmail: 'user_email' in row ? row.user_email : null,
    plan: row.plan,
    method: row.method,
    amountCents: Number(row.amount_cents),
    currency: row.currency,
    status: row.status,
    buyerName: row.buyer_name,
    buyerEmail: row.buyer_email,
    buyerPhone: row.buyer_phone,
    transferReference: row.transfer_reference,
    transferDate: row.transfer_date,
    note: row.note,
    paymentUrl: row.payment_url,
    orderId: row.order_id,
    reviewedBy: row.reviewed_by,
    reviewedAt: row.reviewed_at,
    reviewNote: row.review_note,
    receiptFilename: row.receipt_filename || null,
    receiptMime: row.receipt_mime || null,
    hasReceipt: Boolean(row.receipt_path),
    adminNotes: row.admin_notes || null,
    hasAccessCode: 'access_code_status' in row ? Boolean(row.access_code_status) : undefined,
    accessCodeStatus: 'access_code_status' in row ? row.access_code_status || null : undefined,
    hasActiveAccess: 'has_active_access' in row ? Boolean(row.has_active_access) : undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function createReference(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  const token = randomToken(12).toUpperCase().replace(/[^A-Z0-9]/g, '');
  for (let index = 0; index < 8; index += 1) {
    const source = token[index] || alphabet[Math.floor(Math.random() * alphabet.length)];
    suffix += alphabet.includes(source)
      ? source
      : alphabet[source.charCodeAt(0) % alphabet.length];
  }
  return `PAZ-2026-${suffix}`;
}

export function createPazLead(input: PazLeadInput): { id: string } {
  const fullName = cleanText(input.fullName, 160);
  if (!fullName || fullName.length < 2) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Escribe tu nombre para reservar la información.');
  }
  const email = normalizeEmail(input.email);
  const phone = normalizePhone(input.phone);
  if (!email && !phone) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Necesitamos un correo o un WhatsApp de contacto.');
  }
  if (input.consent === false) {
    throw new ApiError(400, 'CONSENT_REQUIRED', 'Necesitamos tu autorización para contactarte.');
  }
  const id = `pazlead_${randomToken(16)}`;
  const now = nowIso();
  prepare(`
    INSERT INTO paz_leads
      (id, full_name, email, phone, city, church, household_size, whatsapp_opt_in,
       consent, source, campaign, metadata_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)
  `).run(
    id,
    fullName,
    email,
    phone,
    cleanText(input.city, 120),
    cleanText(input.church, 160),
    Number.isInteger(input.householdSize) ? Number(input.householdSize) : null,
    input.whatsappOptIn === false ? 0 : 1,
    cleanText(input.source, 80) || 'landing',
    cleanText(input.campaign, 80) || 'paz-en-la-mesa-2026',
    JSON.stringify(input.metadata || {}),
    now,
    now
  );
  return { id };
}

export function getPazProgram(): CourseProgramRow | null {
  return getProgramRowBySlug(PAZ_PROGRAM_SLUG);
}

export function requirePazProgram(): CourseProgramRow {
  const program = getPazProgram();
  if (!program) {
    throw new ApiError(503, 'PAZ_NOT_READY', 'El taller aún no está aprovisionado en la plataforma.');
  }
  return program;
}

export function pazAmountForPlan(plan: PazPlan): number {
  if (plan === 'scholarship') return PAZ_PRICING.scholarshipCents;
  if (plan === 'official') return PAZ_PRICING.officialCents;
  return PAZ_PRICING.presaleCents;
}

export function assertPazPlanAllowed(plan: PazPlan, now: Date = new Date()): void {
  const forced = (
    process.env.PAZ_FORCE_PHASE ||
    process.env.NEXT_PUBLIC_PAZ_FORCE_PHASE ||
    ''
  ).trim();
  const isTest = process.env.NODE_ENV === 'test';
  if (forced === 'official' || (isTest && forced === 'presale')) {
    return;
  }
  const phase = pazPhaseAt(now);
  if (phase === 'closed') {
    throw new ApiError(409, 'PAZ_CLOSED', 'Las inscripciones del taller ya cerraron.');
  }
  if (plan === 'presale' && phase === 'official') {
    throw new ApiError(
      409,
      'PAZ_PRESALE_ENDED',
      'La preventa terminó el 8 de diciembre a la medianoche. El precio regular vigente es de USD 37 por hogar.'
    );
  }
}

function findPendingIntent(
  userId: string,
  plan: PazPlan,
  method: PazPaymentMethod
): PazPaymentIntentRow | null {
  return (
    (prepare(`
      SELECT * FROM paz_payment_intents
      WHERE user_id = ? AND plan = ? AND method = ? AND status = 'pending'
      ORDER BY created_at DESC LIMIT 1
    `).get(userId, plan, method) as PazPaymentIntentRow | undefined) ?? null
  );
}

export function createPazPaymentIntent(
  user: AuthUser | null,
  input: PazPaymentIntentInput,
  options: { paymentUrl?: string } = {}
): { intent: PazPaymentIntentView; created: boolean } {
  const plan = input.plan;
  if (!['presale', 'official', 'scholarship'].includes(plan)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'El plan seleccionado no es válido.');
  }
  if (!['bank_transfer', 'payphone'].includes(input.method)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'El método de pago no es válido.');
  }
  assertPazPlanAllowed(plan);
  requirePazProgram();

  let targetUserId: string;
  let buyerEmail: string;
  let buyerName: string;

  if (user) {
    targetUserId = user.id;
    buyerEmail = user.email.toLowerCase();
    buyerName =
      cleanText(input.buyerName, 160) ||
      cleanText(user.displayName || user.email, 160) ||
      user.email;
  } else {
    const rawEmail = normalizeEmail(input.buyerEmail);
    if (!rawEmail) {
      throw new ApiError(
        400,
        'VALIDATION_ERROR',
        'Escribe tu correo electrónico para procesar la inscripción.'
      );
    }
    buyerEmail = rawEmail;
    const rawName = cleanText(input.buyerName, 160);
    if (!rawName || rawName.length < 2) {
      throw new ApiError(
        400,
        'VALIDATION_ERROR',
        'Escribe tu nombre y apellido para la inscripción.'
      );
    }
    buyerName = rawName;

    const existingUser = findUserByIdentifier(buyerEmail);
    if (existingUser) {
      targetUserId = existingUser.id;
    } else {
      targetUserId = `usr_${randomToken(16)}`;
      const now = nowIso();
      prepare(`
        INSERT INTO users
          (id, email, email_verified, display_name, username, status, is_minor, created_at, updated_at)
        VALUES (?, ?, 0, ?, ?, 'active', 0, ?, ?)
      `).run(
        targetUserId,
        buyerEmail,
        buyerName,
        uniqueUsernameFromEmail(buyerEmail),
        now,
        now
      );
      prepare(`
        INSERT OR IGNORE INTO user_roles (id, user_id, role_code, granted_by, granted_at)
        VALUES (?, ?, 'student', 'paz_enrollment', ?)
      `).run(`ur_${randomToken(16)}`, targetUserId, now);
    }
  }

  // Capturar o actualizar lead de manera transparente
  try {
    createPazLead({
      fullName: buyerName,
      email: buyerEmail,
      phone: input.buyerPhone,
      city: input.city,
      consent: input.consent !== false,
      source: 'checkout_intent',
      campaign: 'paz-en-la-mesa-2026',
      metadata: { plan, method: input.method },
    });
  } catch {
    // Si ya existe el lead o hay una advertencia menor, continuamos con la orden de pago
  }

  const existing = findPendingIntent(targetUserId, plan, input.method);
  if (existing) {
    if (input.method === 'payphone') {
      // PayPhone rechaza reutilizar un clientTransactionId que ya fue enviado o cancelado.
      prepare(`
        UPDATE paz_payment_intents
        SET status = 'cancelled',
            review_note = 'Reemplazado por nuevo intento de pago en PayPhone',
            updated_at = ?
        WHERE id = ? AND status = 'pending'
      `).run(nowIso(), existing.id);
    } else {
      const updates: string[] = [];
      const params: string[] = [];
      const nextPhone = normalizePhone(input.buyerPhone);
      const nextTransferRef = cleanText(input.transferReference, 120);
      const nextNote = cleanText(input.note, 1000);
      if (nextPhone && nextPhone !== existing.buyer_phone) {
        updates.push('buyer_phone = ?');
        params.push(nextPhone);
      }
      if (nextTransferRef && nextTransferRef !== existing.transfer_reference) {
        updates.push('transfer_reference = ?');
        params.push(nextTransferRef);
      }
      if (nextNote && nextNote !== existing.note) {
        updates.push('note = ?');
        params.push(nextNote);
      }
      if (updates.length > 0) {
        updates.push('updated_at = ?');
        params.push(nowIso(), existing.id);
        prepare(`UPDATE paz_payment_intents SET ${updates.join(', ')} WHERE id = ?`).run(
          ...params
        );
        const refreshed = prepare('SELECT * FROM paz_payment_intents WHERE id = ?').get(
          existing.id
        ) as PazPaymentIntentRow;
        return { intent: toPaymentView(refreshed), created: false };
      }
      return { intent: toPaymentView(existing), created: false };
    }
  }

  const amountCents = pazAmountForPlan(plan);
  const id = `pazpay_${randomToken(16)}`;
  let reference = createReference();
  let attempts = 0;
  while (
    prepare('SELECT id FROM paz_payment_intents WHERE reference = ?').get(reference) &&
    attempts < 8
  ) {
    reference = createReference();
    attempts += 1;
  }
  const now = nowIso();
  const paymentUrl = input.method === 'payphone' ? options.paymentUrl || null : null;
  prepare(`
    INSERT INTO paz_payment_intents
      (id, reference, user_id, plan, method, amount_cents, currency, status,
       buyer_name, buyer_email, buyer_phone, transfer_reference, transfer_date, note,
       payment_url, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    reference,
    targetUserId,
    plan,
    input.method,
    amountCents,
    PAZ_PRICING.currency,
    buyerName,
    buyerEmail,
    normalizePhone(input.buyerPhone),
    cleanText(input.transferReference, 120),
    cleanText(input.transferDate, 40),
    cleanText(input.note, 1000),
    paymentUrl,
    now,
    now
  );
  if (user) {
    writeAudit({
      actor: user,
      action: 'paz.payment_intent.created',
      entityType: 'paz_payment_intent',
      entityId: id,
      after: { reference, plan, method: input.method, amountCents },
    });
  }
  const row = prepare('SELECT * FROM paz_payment_intents WHERE id = ?').get(
    id
  ) as PazPaymentIntentRow;
  return { intent: toPaymentView(row), created: true };
}

export function listPazPaymentIntents(status?: PazPaymentStatus): PazPaymentIntentView[] {
  const program = getProgramRowBySlug(PAZ_PROGRAM_SLUG);
  const resourceId = program?.resource_id || '';
  const rows = (
    status
      ? prepare(`
          SELECT p.*, u.email AS user_email,
            (SELECT ac.status FROM paz_access_codes ac
             WHERE (ac.intent_id = p.id OR LOWER(ac.email) = LOWER(p.buyer_email))
             ORDER BY ac.created_at DESC LIMIT 1) AS access_code_status,
            EXISTS(
              SELECT 1 FROM entitlements e
              WHERE e.user_id = p.user_id AND e.resource_id = ? AND e.status = 'active'
            ) AS has_active_access
          FROM paz_payment_intents p
          LEFT JOIN users u ON u.id = p.user_id
          WHERE p.status = ?
          ORDER BY p.created_at DESC
          LIMIT 500
        `).all(resourceId, status)
      : prepare(`
          SELECT p.*, u.email AS user_email,
            (SELECT ac.status FROM paz_access_codes ac
             WHERE (ac.intent_id = p.id OR LOWER(ac.email) = LOWER(p.buyer_email))
             ORDER BY ac.created_at DESC LIMIT 1) AS access_code_status,
            EXISTS(
              SELECT 1 FROM entitlements e
              WHERE e.user_id = p.user_id AND e.resource_id = ? AND e.status = 'active'
            ) AS has_active_access
          FROM paz_payment_intents p
          LEFT JOIN users u ON u.id = p.user_id
          ORDER BY p.created_at DESC
          LIMIT 500
        `).all(resourceId)
  ) as PazPaymentIntentAdminRow[];
  return rows.map(toPaymentView);
}

function createPaidOrderForIntent(
  intent: PazPaymentIntentRow,
  program: CourseProgramRow,
  productId: string,
  paidAt: string
): string {
  const orderId = `ord_${randomToken(16)}`;
  prepare(`
    INSERT INTO orders
      (id, user_id, status, subtotal_cents, discount_cents, total_cents, currency,
       notes, metadata_json, buyer_email, buyer_name, checkout_mode, registration_status,
       created_at, updated_at, paid_at)
    VALUES (?, ?, 'paid', ?, 0, ?, ?, ?, ?, ?, ?, 'account', 'not_required', ?, ?, ?)
  `).run(
    orderId,
    intent.user_id,
    intent.amount_cents,
    intent.amount_cents,
    intent.currency,
    `Pago ${intent.method} · ${intent.reference}`,
    JSON.stringify({
      source: 'paz-en-la-mesa',
      plan: intent.plan,
      method: intent.method,
      reference: intent.reference,
      transferReference: intent.transfer_reference,
    }),
    intent.buyer_email,
    intent.buyer_name,
    paidAt,
    paidAt,
    paidAt
  );
  prepare(`
    INSERT INTO order_items
      (id, order_id, product_id, title_snapshot, unit_price_cents, quantity)
    VALUES (?, ?, ?, ?, ?, 1)
  `).run(
    `oi_${randomToken(16)}`,
    orderId,
    productId,
    intent.plan === 'scholarship'
      ? 'Beca un Hogar · Paz en la mesa'
      : 'Paz en la mesa, Orden en el bolsillo y fuego en el corazón',
    intent.amount_cents
  );
  return orderId;
}

function productIdForProgram(program: CourseProgramRow): string {
  const linked = program.catalog_product_id
    ? (prepare('SELECT id FROM products WHERE id = ?').get(program.catalog_product_id) as
        | { id: string }
        | undefined)
    : undefined;
  if (linked) return linked.id;
  const created = ensureProgramProduct(program.id);
  if (!created) {
    throw new ApiError(500, 'PAZ_PRODUCT_MISSING', 'No se encontró el producto del taller.');
  }
  return created;
}

export function reviewPazPaymentIntent(
  actor: AuthUser,
  intentId: string,
  action: 'approve' | 'reject',
  note?: string | null
): PazPaymentIntentView {
  if (action !== 'approve' && action !== 'reject') {
    throw new ApiError(400, 'VALIDATION_ERROR', 'La acción de revisión no es válida.');
  }
  const intent = prepare('SELECT * FROM paz_payment_intents WHERE id = ?').get(
    intentId
  ) as PazPaymentIntentRow | undefined;
  if (!intent) throw new ApiError(404, 'PAZ_PAYMENT_NOT_FOUND', 'El pago no existe.');
  if (intent.status !== 'pending') {
    throw new ApiError(409, 'PAZ_PAYMENT_REVIEWED', 'Este pago ya fue revisado.');
  }

  const now = nowIso();
  const reviewNote = cleanText(note, 1000);

  if (action === 'reject') {
    prepare(`
      UPDATE paz_payment_intents
      SET status = 'rejected', reviewed_by = ?, reviewed_at = ?, review_note = ?, updated_at = ?
      WHERE id = ? AND status = 'pending'
    `).run(actor.id, now, reviewNote, now, intent.id);
    writeAudit({
      actor,
      action: 'paz.payment_intent.rejected',
      entityType: 'paz_payment_intent',
      entityId: intent.id,
      before: { status: 'pending' },
      after: { status: 'rejected', note: reviewNote },
    });
    const updated = prepare('SELECT * FROM paz_payment_intents WHERE id = ?').get(
      intent.id
    ) as PazPaymentIntentRow;
    return toPaymentView(updated);
  }

  const program = requirePazProgram();
  const productId = productIdForProgram(program);
  const accessStartsAt = now;
  const accessEndsAt = new Date(new Date(now).getTime() + 365 * 86400000).toISOString();

  withTransaction(() => {
    let orderId = intent.order_id;
    if (!orderId) {
      orderId = createPaidOrderForIntent(intent, program, productId, now);
    }
    if (intent.plan !== 'scholarship') {
      grantEntitlement({
        userId: intent.user_id,
        resourceId: program.resource_id,
        origin: 'purchase',
        originRef: intent.reference,
        startsAt: accessStartsAt,
        endsAt: accessEndsAt,
        grantedBy: actor.id,
        metadata: {
          source: 'paz-en-la-mesa',
          plan: intent.plan,
          method: intent.method,
          intentId: intent.id,
          reference: intent.reference,
        },
      });
      prepare(`
        INSERT INTO enrollments
          (id, user_id, product_id, resource_id, status, origin, order_id, starts_at, ends_at,
           created_at, updated_at)
        VALUES (?, ?, ?, ?, 'active', 'purchase', ?, ?, ?, ?, ?)
      `).run(
        `enr_${randomToken(16)}`,
        intent.user_id,
        productId,
        program.resource_id,
        orderId,
        accessStartsAt,
        accessEndsAt,
        now,
        now
      );
    }
    prepare(`
      UPDATE paz_payment_intents
      SET status = 'approved', reviewed_by = ?, reviewed_at = ?, review_note = ?,
          order_id = ?, updated_at = ?
      WHERE id = ? AND status = 'pending'
    `).run(actor.id, now, reviewNote, orderId, now, intent.id);
  });

  writeAudit({
    actor,
    action: 'paz.payment_intent.approved',
    entityType: 'paz_payment_intent',
    entityId: intent.id,
    before: { status: 'pending' },
    after: { status: 'approved', plan: intent.plan, method: intent.method },
  });

  const updated = prepare('SELECT * FROM paz_payment_intents WHERE id = ?').get(
    intent.id
  ) as PazPaymentIntentRow;
  return toPaymentView(updated);
}

export function findPazPaymentIntentByReference(
  reference: string
): PazPaymentIntentRow | null {
  return (
    (prepare(`
      SELECT * FROM paz_payment_intents
      WHERE reference = ?
      LIMIT 1
    `).get(reference) as PazPaymentIntentRow | undefined) ?? null
  );
}

export function autoApprovePazPayment({
  intentId,
  processor = 'payphone',
  processorTransactionId,
  reviewNote,
}: {
  intentId: string;
  processor?: string;
  processorTransactionId?: string | number;
  reviewNote?: string;
}): {
  intent: PazPaymentIntentView;
  user: { id: string; email: string; displayName: string };
  program: CourseProgramRow;
} {
  const intent = prepare('SELECT * FROM paz_payment_intents WHERE id = ?').get(
    intentId
  ) as PazPaymentIntentRow | undefined;
  if (!intent) throw new ApiError(404, 'PAZ_PAYMENT_NOT_FOUND', 'El pago no existe.');

  const program = requirePazProgram();
  const userRow = prepare('SELECT id, email, display_name FROM users WHERE id = ?').get(
    intent.user_id
  ) as { id: string; email: string; display_name: string } | undefined;
  if (!userRow) {
    throw new ApiError(500, 'USER_NOT_FOUND', 'El usuario asociado al pago no fue encontrado.');
  }

  if (intent.status === 'approved') {
    return {
      intent: toPaymentView(intent),
      user: { id: userRow.id, email: userRow.email, displayName: userRow.display_name },
      program,
    };
  }

  const now = nowIso();
  const productId = productIdForProgram(program);
  const accessStartsAt = now;
  const accessEndsAt = new Date(new Date(now).getTime() + 365 * 86400000).toISOString();
  const finalNote = cleanText(reviewNote, 1000) || `Aprobado por pasarela ${processor}`;

  withTransaction(() => {
    let orderId = intent.order_id;
    if (!orderId) {
      orderId = createPaidOrderForIntent(intent, program, productId, now);
    }
    if (intent.plan !== 'scholarship') {
      grantEntitlement({
        userId: intent.user_id,
        resourceId: program.resource_id,
        origin: 'purchase',
        originRef: intent.reference,
        startsAt: accessStartsAt,
        endsAt: accessEndsAt,
        grantedBy: `gateway_${processor}`,
        metadata: {
          source: 'paz-en-la-mesa',
          plan: intent.plan,
          method: intent.method,
          intentId: intent.id,
          reference: intent.reference,
          processorTransactionId: processorTransactionId ? String(processorTransactionId) : null,
        },
      });
      prepare(`
        INSERT INTO enrollments
          (id, user_id, product_id, resource_id, status, origin, order_id, starts_at, ends_at,
           created_at, updated_at)
        VALUES (?, ?, ?, ?, 'active', 'purchase', ?, ?, ?, ?, ?)
      `).run(
        `enr_${randomToken(16)}`,
        intent.user_id,
        productId,
        program.resource_id,
        orderId,
        accessStartsAt,
        accessEndsAt,
        now,
        now
      );
    }
    prepare(`
      UPDATE paz_payment_intents
      SET status = 'approved', reviewed_by = NULL, reviewed_at = ?, review_note = ?,
          order_id = ?, updated_at = ?
      WHERE id = ? AND status = 'pending'
    `).run(now, finalNote, orderId, now, intent.id);
  });

  const updated = prepare('SELECT * FROM paz_payment_intents WHERE id = ?').get(
    intent.id
  ) as PazPaymentIntentRow;

  return {
    intent: toPaymentView(updated),
    user: { id: userRow.id, email: userRow.email, displayName: userRow.display_name },
    program,
  };
}

export interface PazChallengeDayView {
  day: number;
  title: string;
  passage: string;
  focus: string;
  practice: string;
  prayer: string;
  completed: boolean;
  note: string | null;
  completedAt: string | null;
}

export function getPazChallengeProgress(userId: string, programId: string): PazChallengeDayView[] {
  const rows = prepare(`
    SELECT day, completed, note, completed_at, updated_at
    FROM paz_challenge_progress
    WHERE user_id = ? AND program_id = ?
    ORDER BY day
  `).all(userId, programId) as PazChallengeRow[];
  const byDay = new Map(rows.map((row) => [Number(row.day), row]));
  return PAZ_CHALLENGE_DAYS.map((definition) => {
    const row = byDay.get(definition.day);
    return {
      day: definition.day,
      title: definition.title,
      passage: definition.passage,
      focus: definition.focus,
      practice: definition.practice,
      prayer: definition.prayer,
      completed: Boolean(row && Number(row.completed) === 1),
      note: row?.note || null,
      completedAt: row?.completed_at || null,
    };
  });
}

export function setPazChallengeDay(
  user: AuthUser,
  input: { day: number; completed: boolean; note?: string | null }
): PazChallengeDayView[] {
  if (!Number.isInteger(input.day) || input.day < 1 || input.day > 7) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'El día del reto debe estar entre 1 y 7.');
  }
  const program = requirePazProgram();
  assertProgramAccess(user, program);
  const note = cleanText(input.note, 1200);
  const now = nowIso();
  prepare(`
    INSERT INTO paz_challenge_progress
      (id, user_id, program_id, day, completed, note, completed_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, program_id, day) DO UPDATE SET
      completed = excluded.completed,
      note = excluded.note,
      completed_at = excluded.completed_at,
      updated_at = excluded.updated_at
  `).run(
    `pazch_${randomToken(16)}`,
    user.id,
    program.id,
    input.day,
    input.completed ? 1 : 0,
    note,
    input.completed ? now : null,
    now,
    now
  );
  writeAudit({
    actor: user,
    action: 'paz.challenge.updated',
    entityType: 'paz_challenge_progress',
    entityId: `${user.id}:${program.id}:${input.day}`,
    after: { day: input.day, completed: input.completed },
  });
  return getPazChallengeProgress(user.id, program.id);
}

export function attachPazPaymentReceipt(
  intentId: string,
  receipt: {
    filename: string;
    mime: string;
    storagePath: string;
    dataBase64?: string;
    sizeBytes?: number;
  }
): PazPaymentIntentView {
  const now = nowIso();
  const safeFilename = cleanText(receipt.filename, 180) || 'comprobante';
  const safeMime = cleanText(receipt.mime, 100) || 'application/octet-stream';
  if (receipt.dataBase64) {
    prepare(`
      INSERT INTO paz_payment_receipts (intent_id, filename, mime, size_bytes, data_base64, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(intent_id) DO UPDATE SET
        filename = excluded.filename,
        mime = excluded.mime,
        size_bytes = excluded.size_bytes,
        data_base64 = excluded.data_base64,
        created_at = excluded.created_at
    `).run(
      intentId,
      safeFilename,
      safeMime,
      receipt.sizeBytes ?? Math.floor((receipt.dataBase64.length * 3) / 4),
      receipt.dataBase64,
      now
    );
  }
  prepare(`
    UPDATE paz_payment_intents
    SET receipt_filename = ?, receipt_mime = ?, receipt_path = ?, updated_at = ?
    WHERE id = ?
  `).run(
    safeFilename,
    safeMime,
    receipt.storagePath,
    now,
    intentId
  );
  const row = prepare('SELECT * FROM paz_payment_intents WHERE id = ?').get(
    intentId
  ) as PazPaymentIntentRow;
  return toPaymentView(row);
}

export function updatePazPaymentAdminInfo(
  actor: AuthUser,
  intentId: string,
  input: {
    buyerName?: string | null;
    buyerPhone?: string | null;
    transferReference?: string | null;
    adminNotes?: string | null;
  }
): PazPaymentIntentView {
  const existing = prepare('SELECT * FROM paz_payment_intents WHERE id = ?').get(
    intentId
  ) as PazPaymentIntentRow | undefined;
  if (!existing) {
    throw new ApiError(404, 'PAZ_PAYMENT_NOT_FOUND', 'La inscripción no existe.');
  }
  const nextName = cleanText(input.buyerName, 160) || existing.buyer_name;
  const nextPhone =
    input.buyerPhone !== undefined ? normalizePhone(input.buyerPhone) : existing.buyer_phone;
  const nextTransferRef =
    input.transferReference !== undefined
      ? cleanText(input.transferReference, 120)
      : existing.transfer_reference;
  const nextAdminNotes =
    input.adminNotes !== undefined ? cleanText(input.adminNotes, 1200) : existing.admin_notes || null;
  const now = nowIso();

  prepare(`
    UPDATE paz_payment_intents
    SET buyer_name = ?, buyer_phone = ?, transfer_reference = ?, admin_notes = ?, updated_at = ?
    WHERE id = ?
  `).run(nextName, nextPhone, nextTransferRef, nextAdminNotes, now, intentId);

  writeAudit({
    actor,
    action: 'paz.payment_intent.updated',
    entityType: 'paz_payment_intent',
    entityId: intentId,
    before: {
      buyerName: existing.buyer_name,
      buyerPhone: existing.buyer_phone,
      transferReference: existing.transfer_reference,
      adminNotes: existing.admin_notes || null,
    },
    after: {
      buyerName: nextName,
      buyerPhone: nextPhone,
      transferReference: nextTransferRef,
      adminNotes: nextAdminNotes,
    },
  });

  const updated = prepare('SELECT * FROM paz_payment_intents WHERE id = ?').get(
    intentId
  ) as PazPaymentIntentRow;
  return toPaymentView(updated);
}

export interface PazEnrollmentResetSummary {
  deletedIntents: number;
  deletedCodes: number;
  deletedLeads: number;
  deletedEnrollments: number;
  deletedEntitlements: number;
  deletedOrders: number;
}

/**
 * Reinicia los registros de inscripción, pagos de prueba, códigos y analítica
 * del taller «Paz en la mesa» para comenzar el conteo real desde cero,
 * preservando las cuentas de administradores/docentes y sus accesos manuales.
 */
export function resetPazEnrollments(actor: AuthUser): PazEnrollmentResetSummary {
  const program = getPazProgram();
  const staffRows = prepare(`
    SELECT DISTINCT user_id FROM user_roles
    WHERE role_code IN ('platform_owner', 'principal_admin', 'delegated_admin', 'instructor')
      AND revoked_at IS NULL
  `).all() as Array<{ user_id: string }>;
  const staffIds = new Set(staffRows.map((r) => r.user_id));

  const summary = withTransaction((): PazEnrollmentResetSummary => {
    const deletedIntents = Number(
      prepare('DELETE FROM paz_payment_intents').run().changes || 0
    );
    const deletedCodes = Number(
      prepare('DELETE FROM paz_access_codes').run().changes || 0
    );
    const deletedLeads = Number(
      prepare('DELETE FROM paz_leads').run().changes || 0
    );

    let deletedEnrollments = 0;
    let deletedEntitlements = 0;
    let deletedOrders = 0;

    if (program) {
      prepare('DELETE FROM paz_student_sessions WHERE program_id = ?').run(program.id);
      prepare('DELETE FROM paz_lesson_activity WHERE program_id = ?').run(program.id);
      prepare('DELETE FROM paz_challenge_progress WHERE program_id = ?').run(program.id);

      const enrRows = prepare(
        'SELECT id, user_id FROM enrollments WHERE resource_id = ?'
      ).all(program.resource_id) as Array<{ id: string; user_id: string }>;
      for (const row of enrRows) {
        if (!staffIds.has(row.user_id)) {
          deletedEnrollments += Number(
            prepare('DELETE FROM enrollments WHERE id = ?').run(row.id).changes || 0
          );
        }
      }

      const entRows = prepare(
        "SELECT id, user_id, origin FROM entitlements WHERE resource_id = ? AND origin <> 'manual_owner'"
      ).all(program.resource_id) as Array<{ id: string; user_id: string; origin: string }>;
      for (const row of entRows) {
        if (!staffIds.has(row.user_id)) {
          deletedEntitlements += Number(
            prepare('DELETE FROM entitlements WHERE id = ?').run(row.id).changes || 0
          );
        }
      }

      const productId = productIdForProgram(program);
      const orderRows = prepare(`
        SELECT DISTINCT o.id, o.user_id
        FROM orders o
        JOIN order_items oi ON oi.order_id = o.id
        WHERE oi.product_id = ?
      `).all(productId) as Array<{ id: string; user_id: string }>;
      for (const row of orderRows) {
        if (!staffIds.has(row.user_id)) {
          prepare('DELETE FROM order_items WHERE order_id = ?').run(row.id);
          deletedOrders += Number(
            prepare('DELETE FROM orders WHERE id = ?').run(row.id).changes || 0
          );
        }
      }
    }

    return {
      deletedIntents,
      deletedCodes,
      deletedLeads,
      deletedEnrollments,
      deletedEntitlements,
      deletedOrders,
    };
  });

  writeAudit({
    actor,
    action: 'paz.enrollments.reset',
    entityType: 'course_program',
    entityId: program?.id || PAZ_PROGRAM_SLUG,
    after: summary,
  });

  return summary;
}
