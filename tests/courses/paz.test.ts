import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { prepare } from '../../src/server/db';
import { nowIso } from '../../src/server/db/sqlite';
import { createUser, actor } from '../platform/helpers';
import {
  addLesson,
  addModule,
  createProgram,
  getProgramDetail,
  getProgramRowBySlug,
  getLessonForStudent,
  markLessonProgress,
} from '../../src/server/domain/coursePrograms';
import { grantEntitlement } from '../../src/server/domain/access';
import {
  assertPazPlanAllowed,
  autoApprovePazPayment,
  createPazLead,
  createPazPaymentIntent,
  findPazPaymentIntentByReference,
  getPazChallengeProgress,
  reviewPazPaymentIntent,
  setPazChallengeDay,
} from '../../src/server/domain/paz';
import {
  PAZ_BRAND,
  PAZ_CLASSES,
  PAZ_OFFICIAL_WHATSAPP_PHONE,
} from '../../src/lib/paz-en-la-mesa/content';
import {
  isPazPresale,
  pazPhaseAt,
  pazPriceCentsAt,
  pazPublicConfig,
} from '../../src/lib/paz-en-la-mesa/config';
import { buildPazCertificateDocument } from '../../src/lib/paz-en-la-mesa/certificatePdfGenerator';

const RELEASE_AT = '2099-12-08T17:00:00.000Z';

function ensurePazProgram(): string {
  const existing = getProgramRowBySlug('paz-en-la-mesa');
  if (existing) return existing.id;
  const program = createProgram({
    kind: 'workshop',
    title: 'Paz en la mesa, Orden en el bolsillo y fuego en el corazón',
    slug: 'paz-en-la-mesa',
    status: 'published',
    releaseAt: RELEASE_AT,
    metadata: { sequential: false, releaseAt: RELEASE_AT, pazEnLaMesa: true },
  });
  for (let number = 1; number <= 4; number += 1) {
    const module = addModule(program.id, {
      title: `Clase 0${number}`,
      kind: 'unit',
      position: number,
    });
    prepare('UPDATE course_modules SET metadata_json = ? WHERE id = ?').run(
      JSON.stringify({ pazClassNumber: number }),
      module.id
    );
    for (let block = 1; block <= 4; block += 1) {
      addLesson(program.id, module.id, {
        title: `Bloque ${block}`,
        position: block,
        videoIds: [],
        releaseAt: RELEASE_AT,
      });
    }
  }
  return program.id;
}

function pazStudent() {
  const userId = createUser({
    email: `paz-student-${Date.now()}-${Math.random()}@test.local`,
    roles: ['student'],
  });
  const programId = ensurePazProgram();
  const program = getProgramRowBySlug('paz-en-la-mesa');
  assert.ok(program);
  grantEntitlement({
    userId,
    resourceId: program.resource_id,
    origin: 'manual_owner',
    originRef: `paz-test-${userId}`,
  });
  return { userId, user: actor(userId), programId };
}

test('el taller en preventa muestra los bloques pero oculta video y materiales', () => {
  const { userId } = pazStudent();
  const program = getProgramRowBySlug('paz-en-la-mesa');
  assert.ok(program);
  const detail = getProgramDetail(program, { userId });
  assert.equal(detail.program.released, false);
  assert.equal(detail.modules.length, 4);
  const lessons = detail.modules.flatMap((module) => module.lessons);
  assert.equal(lessons.length, 16);
  assert.equal(lessons.every((lesson) => lesson.released === false), true);
  assert.equal(lessons.every((lesson) => lesson.videoIds.length === 0), true);
  assert.equal(lessons.every((lesson) => lesson.materials.length === 0), true);
  assert.equal(getLessonForStudent(lessons[0].id, userId), null);
  assert.throws(
    () => markLessonProgress(actor(userId), lessons[0].id, { completed: true }),
    /LESSON_NOT_RELEASED|se habilita/
  );
});

test('un pago aprobado activa derecho, orden pagada y matrícula', () => {
  const { userId, user } = pazStudent();
  const admin = actor(
    createUser({
      email: `paz-admin-${Date.now()}-${Math.random()}@test.local`,
      roles: ['principal_admin'],
    })
  );
  const program = getProgramRowBySlug('paz-en-la-mesa');
  assert.ok(program);
  const now = nowIso();
  const intentId = `pazpay_test_${Date.now()}`;
  prepare(`
    INSERT INTO paz_payment_intents
      (id, reference, user_id, plan, method, amount_cents, currency, status,
       buyer_name, buyer_email, transfer_reference, created_at, updated_at)
    VALUES (?, ?, ?, 'presale', 'bank_transfer', 2700, 'USD', 'pending',
            'Familia Prueba', ?, 'TEST-001', ?, ?)
  `).run(
    intentId,
    `PAZ-TEST-${Date.now()}`,
    user.id,
    user.email,
    now,
    now
  );

  const approved = reviewPazPaymentIntent(admin, intentId, 'approve', 'Validado en prueba');
  assert.equal(approved.status, 'approved');
  assert.ok(approved.orderId);

  const entitlements = prepare(
    "SELECT * FROM entitlements WHERE user_id = ? AND resource_id = ? AND status = 'active'"
  ).all(user.id, program.resource_id) as Array<{ id: string; origin: string }>;
  assert.equal(entitlements.some((item) => item.origin === 'purchase'), true);
  const order = prepare('SELECT * FROM orders WHERE id = ?').get(approved.orderId) as {
    status: string;
    total_cents: number;
  };
  assert.equal(order.status, 'paid');
  assert.equal(Number(order.total_cents), 2700);
  const enrollment = prepare('SELECT * FROM enrollments WHERE order_id = ?').get(
    approved.orderId
  ) as { status: string } | undefined;
  assert.equal(enrollment?.status, 'active');
});

test('autoApprovePazPayment aprueba automáticamente con PayPhone y matricula al usuario', () => {
  const { user } = pazStudent();
  const program = getProgramRowBySlug('paz-en-la-mesa');
  assert.ok(program);
  const now = nowIso();
  const intentId = `pazpay_payphone_${Date.now()}`;
  const reference = `PAZ-PAYPHONE-${Date.now()}`;
  prepare(`
    INSERT INTO paz_payment_intents
      (id, reference, user_id, plan, method, amount_cents, currency, status,
       buyer_name, buyer_email, created_at, updated_at)
    VALUES (?, ?, ?, 'presale', 'payphone', 2700, 'USD', 'pending',
            'Comprador PayPhone', ?, ?, ?)
  `).run(intentId, reference, user.id, user.email, now, now);

  const found = findPazPaymentIntentByReference(reference);
  assert.ok(found);
  assert.equal(found.id, intentId);

  const result = autoApprovePazPayment({
    intentId,
    processor: 'payphone',
    processorTransactionId: 998877,
    reviewNote: 'Aprobado vía PayPhone V2 SDK Test',
  });

  assert.equal(result.intent.status, 'approved');
  assert.ok(result.intent.orderId);

  const enrollment = prepare('SELECT * FROM enrollments WHERE order_id = ?').get(
    result.intent.orderId
  ) as { status: string } | undefined;
  assert.equal(enrollment?.status, 'active');
});

test('el reto de 7 días guarda el checklist por alumno y el lead queda registrado', () => {
  const { user } = pazStudent();
  const program = getProgramRowBySlug('paz-en-la-mesa');
  assert.ok(program);

  const lead = createPazLead({
    fullName: 'Familia Interesada',
    email: `lead-${Date.now()}@test.local`,
    phone: '+593 99 999 9999',
    consent: true,
  });
  assert.match(lead.id, /^pazlead_/);

  const initial = getPazChallengeProgress(user.id, program.id);
  assert.equal(initial.length, 7);
  assert.equal(initial.every((day) => day.completed === false), true);

  const updated = setPazChallengeDay(user, {
    day: 3,
    completed: true,
    note: 'Consagramos el presupuesto familiar.',
  });
  assert.equal(updated.filter((day) => day.completed).length, 1);
  assert.equal(updated[2].completed, true);
  assert.equal(updated[2].note, 'Consagramos el presupuesto familiar.');
});

test('identidad estricta sin títulos pastorales y número oficial de WhatsApp', () => {
  assert.equal(PAZ_BRAND.hosts, 'Samuel y Gabby Palacio');
  assert.equal(PAZ_BRAND.institution, 'Wisdom Academy');
  assert.equal(PAZ_OFFICIAL_WHATSAPP_PHONE, '+593998755759');
  assert.equal(pazPublicConfig.officialWhatsappPhone, '+593998755759');
  assert.equal(/pastor|pastora|maim/i.test(PAZ_BRAND.hosts), false);
  for (const c of PAZ_CLASSES) {
    assert.equal(/pastor|pastora/i.test(c.leader), false);
  }
});

test('un visitante sin sesión puede iniciar intención de pago con creación de cuenta automática', () => {
  ensurePazProgram();
  const guestEmail = `guest-paz-${Date.now()}@test.local`;
  const result = createPazPaymentIntent(null, {
    plan: 'scholarship',
    method: 'bank_transfer',
    buyerName: 'Familia Invitada',
    buyerEmail: guestEmail,
    buyerPhone: '+593998755759',
    city: 'Quito',
    consent: true,
  });

  assert.ok(result.intent);
  assert.equal(result.created, true);
  assert.match(result.intent.reference, /^PAZ-2026-/);
  assert.equal(result.intent.buyerEmail, guestEmail);
  assert.equal(result.intent.buyerName, 'Familia Invitada');

  const userRow = prepare('SELECT * FROM users WHERE email = ?').get(guestEmail) as {
    id: string;
    display_name: string;
  } | undefined;
  assert.ok(userRow);
  assert.equal(userRow.display_name, 'Familia Invitada');

  const roleRow = prepare('SELECT * FROM user_roles WHERE user_id = ? AND role_code = ?').get(
    userRow.id,
    'student'
  ) as { role_code: string } | undefined;
  assert.ok(roleRow);
});

test('recursos multimedia del taller (tráiler, clases 1 a 4 y cuaderno pdf) configurados correctamente', () => {
  assert.ok(pazPublicConfig.trailerVideoUrl.includes('OQUIbCicITA'));
  assert.ok(pazPublicConfig.classVideos.class1.includes('Fiv6IQ-omIs'));
  assert.ok(pazPublicConfig.classVideos.class2.includes('2QsNl6rIEzA'));
  assert.ok(pazPublicConfig.classVideos.class3.includes('r0jVCPHmYZ0'));
  assert.ok(pazPublicConfig.classVideos.class4.includes('AB6t2eO0SWk'));
  assert.equal(pazPublicConfig.notebookUrl, '/docs/cuaderno-de-trabajo-paz-en-la-mesa.pdf');

  const pdfDiskPath = path.join(process.cwd(), 'public', 'docs', 'cuaderno-de-trabajo-paz-en-la-mesa.pdf');
  assert.equal(existsSync(pdfDiskPath), true, 'El archivo PDF del cuaderno debe existir en public/docs');
});

test('después del 8 de diciembre la preventa queda cerrada y solo aplica precio regular USD 37', () => {
  const prevForce = process.env.PAZ_FORCE_PHASE;
  const prevPublicForce = process.env.NEXT_PUBLIC_PAZ_FORCE_PHASE;
  delete process.env.PAZ_FORCE_PHASE;
  delete process.env.NEXT_PUBLIC_PAZ_FORCE_PHASE;
  try {
    const afterPresale = new Date('2026-12-09T07:00:00-05:00');
    assert.equal(pazPhaseAt(afterPresale), 'official');
    assert.equal(isPazPresale(afterPresale), false);
    assert.equal(pazPriceCentsAt(afterPresale), 3700);
    assert.throws(
      () => assertPazPlanAllowed('presale', afterPresale),
      /La preventa terminó/
    );
    assert.doesNotThrow(() => assertPazPlanAllowed('official', afterPresale));
    assert.doesNotThrow(() => assertPazPlanAllowed('scholarship', afterPresale));
  } finally {
    if (prevForce !== undefined) process.env.PAZ_FORCE_PHASE = prevForce;
    if (prevPublicForce !== undefined) process.env.NEXT_PUBLIC_PAZ_FORCE_PHASE = prevPublicForce;
  }
});

test('el certificado del taller genera un PDF válido con las firmas de Samuel y Gabby Palacio', () => {
  const { doc, filename } = buildPazCertificateDocument({
    studentName: 'Familia Pérez Gómez',
    studentEmail: 'familia@example.com',
    referenceCode: 'PAZ-2026-001',
    issuedAt: '2026-12-09T12:00:00-05:00',
  });
  assert.equal(filename, 'certificado-paz-en-la-mesa-familia-perez-gomez.pdf');
  const pdfBytes = Buffer.from(doc.output('arraybuffer'));
  assert.ok(pdfBytes.length > 50_000, 'El PDF debe incluir ambas firmas PNG incrustadas');
  assert.equal(pdfBytes.subarray(0, 5).toString('ascii'), '%PDF-');
});



