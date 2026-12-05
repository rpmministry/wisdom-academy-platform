/**
 * ==============================================================================
 * PROYECTO: Wisdom Academy Platform
 * ARCHIVO: src/server/domain/pazAnalytics.ts
 *
 * PROPÓSITO:
 * Motor de analítica educativa y seguimiento de estudiantes para el taller
 * «Paz en la mesa, orden en el bolsillo y fuego en el corazón».
 *
 * CRITERIOS DE MEDICIÓN:
 * - Distingue entre tiempo activo real (interacciones) y tiempo inactivo/pestaña oculta.
 * - Registra sesiones de ingreso, duración efectiva y actividad por clase.
 * - Excluye cuentas de prueba (is_test = 1) de estadísticas comerciales y de ventas.
 * - Regla objetiva de finalización de clase: confirmación de avance o umbral de interacción.
 * ==============================================================================
 */

import { prepare, withTransaction } from '../db';
import { nowIso } from '../db/sqlite';
import type { AuthUser } from '../auth/authorization';
import { getProgramRowBySlug } from './coursePrograms';
import { PAZ_PROGRAM_SLUG } from '@/lib/paz-en-la-mesa/content';
import { enqueuePazSyncEvent } from './pazGoogleSync';

export interface PazHeartbeatInput {
  programSlug?: string;
  lessonId?: string;
  classNumber?: number;
  blockNumber?: number;
  activeSeconds: number;
  idleSeconds?: number;
  videoSeconds?: number;
  isVideoPlaying?: boolean;
  clientIp?: string;
  userAgent?: string;
}

export interface PazGeneralKpis {
  totalRegistrations: number;
  confirmedPayments: number;
  pendingBankTransfers: number;
  pendingRegistrations: number;
  totalEnrolled: number;
  gatewayEnrolled: number;
  transferEnrolled: number;
  adminEnrolled: number;
  activatedAccounts: number;
  neverLoggedIn: number;
  loggedInAtLeastOnce: number;
  recentlyActiveCount: number; // activo en las últimas 48h
  suspendedCount: number;
  totalCodesGenerated: number;
  pendingCodes: number;
  redeemedCodes: number;
  revokedCodes: number;
  totalActiveHours: number;
  averageActiveMinutesPerStudent: number;
  classMetrics: Array<{
    classNumber: number;
    title: string;
    studentCount: number;
    completedCount: number;
    averageMinutes: number;
    totalVideoPlays: number;
  }>;
}

export interface PazStudentDetailView {
  userId: string;
  fullName: string;
  email: string;
  phone: string | null;
  enrolledAt: string;
  plan: string;
  paymentMethod: string;
  paymentStatus: string;
  activationMethod: string;
  activatedAt: string | null;
  firstLoginAt: string | null;
  lastLoginAt: string | null;
  totalSessions: number;
  totalActiveMinutes: number;
  totalVideoMinutes: number;
  classesProgress: Array<{
    classNumber: number;
    activeMinutes: number;
    videoMinutes: number;
    completed: boolean;
    lastActiveAt: string | null;
  }>;
  overallProgressPercent: number;
  isTest: boolean;
}

/**
 * Registra un latido (heartbeat) periódico de actividad activa de un estudiante en el taller.
 */
export function recordPazHeartbeat(user: AuthUser, input: PazHeartbeatInput): {
  recorded: boolean;
  sessionId: string;
} {
  const programSlug = input.programSlug || PAZ_PROGRAM_SLUG;
  const program = getProgramRowBySlug(programSlug);
  if (!program) return { recorded: false, sessionId: '' };

  const now = nowIso();
  const activeSecs = Math.max(0, Math.min(120, Math.round(input.activeSeconds || 0)));
  const idleSecs = Math.max(0, Math.min(300, Math.round(input.idleSeconds || 0)));
  const videoSecs = Math.max(0, Math.min(120, Math.round(input.videoSeconds || 0)));

  // Determinar si el usuario es cuenta de prueba
  const testCheck = prepare(`
    SELECT is_test FROM paz_payment_intents WHERE user_id = ?
    UNION
    SELECT is_test FROM paz_access_codes WHERE user_id = ?
  `).get(user.id, user.id) as { is_test: number } | undefined;
  const isTest = testCheck?.is_test ? 1 : 0;

  return withTransaction(() => {
    // 1. Buscar o actualizar la sesión activa (menos de 30 minutos desde el último latido)
    const activeSession = prepare(`
      SELECT id, started_at, active_seconds, idle_seconds, video_seconds
      FROM paz_student_sessions
      WHERE user_id = ? AND program_id = ? AND status = 'active'
      ORDER BY started_at DESC
      LIMIT 1
    `).get(user.id, program.id) as
      | {
          id: string;
          started_at: string;
          active_seconds: number;
          idle_seconds: number;
          video_seconds: number;
        }
      | undefined;

    let sessionId: string;

    if (activeSession) {
      sessionId = activeSession.id;
      prepare(`
        UPDATE paz_student_sessions
        SET active_seconds = active_seconds + ?,
            idle_seconds = idle_seconds + ?,
            video_seconds = video_seconds + ?,
            last_heartbeat_at = ?,
            ended_at = ?,
            updated_at = ?
        WHERE id = ?
      `).run(activeSecs, idleSecs, videoSecs, now, now, now, sessionId);
    } else {
      sessionId = `sess_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      prepare(`
        INSERT INTO paz_student_sessions (
          id, user_id, program_id, started_at, last_heartbeat_at, ended_at,
          active_seconds, idle_seconds, video_seconds, ip_address, user_agent,
          status, is_test, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
      `).run(
        sessionId,
        user.id,
        program.id,
        now,
        now,
        now,
        activeSecs,
        idleSecs,
        videoSecs,
        input.clientIp || null,
        input.userAgent || null,
        isTest,
        now,
        now
      );
    }

    // 2. Si el latido corresponde a una clase y lección específica, actualizar paz_lesson_activity
    if (input.lessonId && input.classNumber) {
      const lessonRow = prepare('SELECT module_id FROM course_lessons WHERE id = ?').get(input.lessonId) as
        | { module_id: string }
        | undefined;

      if (lessonRow) {
        const blockNum = input.blockNumber || 1;
        const playsIncrement = input.isVideoPlaying && videoSecs > 10 ? 1 : 0;

        prepare(`
          INSERT INTO paz_lesson_activity (
            id, user_id, program_id, module_id, lesson_id, class_number, block_number,
            active_seconds, video_seconds, play_count, completed, last_active_at,
            is_test, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
          ON CONFLICT(user_id, lesson_id) DO UPDATE SET
            active_seconds = active_seconds + excluded.active_seconds,
            video_seconds = video_seconds + excluded.video_seconds,
            play_count = play_count + excluded.play_count,
            last_active_at = excluded.last_active_at,
            updated_at = excluded.updated_at
        `).run(
          `act_${user.id}_${input.lessonId}`,
          user.id,
          program.id,
          lessonRow.module_id,
          input.lessonId,
          input.classNumber,
          blockNum,
          activeSecs,
          videoSecs,
          playsIncrement,
          now,
          isTest,
          now,
          now
        );
      }
    }

    return { recorded: true, sessionId };
  });
}

/**
 * Obtiene los KPIs consolidados del taller, excluyendo cuentas de prueba para análisis comercial.
 */
export function getPazGeneralKpis(options: { includeTest?: boolean } = {}): PazGeneralKpis {
  const program = getProgramRowBySlug(PAZ_PROGRAM_SLUG);
  const programId = program?.id || '';
  const testFilter = options.includeTest ? '' : 'AND (is_test = 0 OR is_test IS NULL)';
  const entTestFilter = options.includeTest
    ? ''
    : `AND (
        NOT EXISTS (SELECT 1 FROM paz_payment_intents pi WHERE pi.user_id = e.user_id AND pi.is_test = 1)
        OR EXISTS (SELECT 1 FROM paz_payment_intents pi2 WHERE pi2.user_id = e.user_id AND (pi2.is_test = 0 OR pi2.is_test IS NULL))
      )
      AND NOT EXISTS (
        SELECT 1 FROM paz_access_codes ac
        WHERE ac.user_id = e.user_id AND ac.is_test = 1
          AND NOT EXISTS (SELECT 1 FROM paz_access_codes ac2 WHERE ac2.user_id = e.user_id AND (ac2.is_test = 0 OR ac2.is_test IS NULL))
      )`;

  // Inscritos por pasarela vs transferencia
  const totalIntents = prepare(`
    SELECT
      COUNT(*) AS total,
      SUM(CASE WHEN method = 'payphone' AND status = 'approved' THEN 1 ELSE 0 END) AS gateway,
      SUM(CASE WHEN method = 'bank_transfer' AND status = 'approved' THEN 1 ELSE 0 END) AS transfer,
      SUM(CASE WHEN method = 'bank_transfer' AND status = 'pending' THEN 1 ELSE 0 END) AS pending_transfer,
      SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS total_pending,
      SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) AS total_approved
    FROM paz_payment_intents
    WHERE 1=1 ${testFilter}
  `).get() as {
    total: number;
    gateway: number;
    transfer: number;
    pending_transfer: number;
    total_pending: number;
    total_approved: number;
  };

  // Total de alumnos con derecho vigente
  const entitlementsRow = prepare(`
    SELECT
      COUNT(DISTINCT e.user_id) AS total_entitled,
      SUM(CASE WHEN e.origin = 'manual_owner' THEN 1 ELSE 0 END) AS admin_grant
    FROM entitlements e
    WHERE e.resource_id = ? AND e.status = 'active' ${entTestFilter}
  `).get(program?.resource_id || '') as { total_entitled: number; admin_grant: number };

  // Códigos de acceso
  const codesRow = prepare(`
    SELECT
      COUNT(*) AS total_codes,
      SUM(CASE WHEN status = 'generated' OR status = 'sent' THEN 1 ELSE 0 END) AS pending_codes,
      SUM(CASE WHEN status = 'redeemed' THEN 1 ELSE 0 END) AS redeemed_codes,
      SUM(CASE WHEN status = 'revoked' THEN 1 ELSE 0 END) AS revoked_codes
    FROM paz_access_codes
    WHERE 1=1 ${testFilter}
  `).get() as { total_codes: number; pending_codes: number; redeemed_codes: number; revoked_codes: number };

  // Sesiones de actividad y tiempo acumulado
  const sessionsAgg = prepare(`
    SELECT
      COUNT(DISTINCT user_id) AS users_with_sessions,
      SUM(active_seconds) AS total_active_seconds
    FROM paz_student_sessions
    WHERE program_id = ? ${testFilter}
  `).get(programId) as { users_with_sessions: number; total_active_seconds: number };

  // Usuarios inscritos que han iniciado sesión al menos una vez (heartbeat o sesión auth)
  const loginsAgg = prepare(`
    SELECT COUNT(DISTINCT user_id) AS users_with_login
    FROM (
      SELECT user_id FROM paz_student_sessions WHERE program_id = ? ${testFilter}
      UNION
      SELECT s.user_id
      FROM sessions s
      JOIN entitlements e ON e.user_id = s.user_id
      WHERE e.resource_id = ? AND e.status = 'active' ${entTestFilter}
    )
  `).get(programId, program?.resource_id || '') as { users_with_login: number };

  // Activos en últimas 48 horas
  const recentCutoff = new Date(Date.now() - 48 * 3600 * 1000).toISOString();
  const recentActiveRow = prepare(`
    SELECT COUNT(DISTINCT user_id) AS recent_count
    FROM (
      SELECT user_id FROM paz_student_sessions
      WHERE program_id = ? AND last_heartbeat_at >= ? ${testFilter}
      UNION
      SELECT s.user_id
      FROM sessions s
      JOIN entitlements e ON e.user_id = s.user_id
      WHERE e.resource_id = ? AND e.status = 'active' AND s.last_seen_at >= ? ${entTestFilter}
    )
  `).get(programId, recentCutoff, program?.resource_id || '', recentCutoff) as { recent_count: number };

  // Métricas por clase (1 a 4)
  const classNames = [
    'Clase 01: La Mesa — Limpiar el plato',
    'Clase 02: El Bolsillo — Orden y presupuesto',
    'Clase 03: El Corazón — Oír a Dios',
    'Clase 04: El Altar — Fuego en el hogar',
  ];

  const classMetrics = [1, 2, 3, 4].map((num) => {
    const agg = prepare(`
      SELECT
        COUNT(DISTINCT user_id) AS student_count,
        SUM(CASE WHEN completed = 1 THEN 1 ELSE 0 END) AS completed_count,
        SUM(active_seconds) AS total_seconds,
        SUM(play_count) AS total_plays
      FROM paz_lesson_activity
      WHERE program_id = ? AND class_number = ? ${testFilter}
    `).get(programId, num) as {
      student_count: number;
      completed_count: number;
      total_seconds: number;
      total_plays: number;
    };

    const lpAgg = prepare(`
      SELECT
        COUNT(DISTINCT lp.user_id) AS lp_students,
        COUNT(DISTINCT CASE WHEN lp.status = 'completed' THEN lp.user_id END) AS lp_completed
      FROM lesson_progress lp
      JOIN course_lessons cl ON cl.id = lp.lesson_id
      JOIN course_modules cm ON cm.id = cl.module_id
      WHERE cm.program_id = ? AND cm.position = ?
        AND EXISTS (
          SELECT 1 FROM entitlements e
          WHERE e.user_id = lp.user_id AND e.resource_id = ? AND e.status = 'active' ${entTestFilter}
        )
    `).get(programId, num, program?.resource_id || '') as {
      lp_students: number;
      lp_completed: number;
    };

    const students = Math.max(Number(agg?.student_count || 0), Number(lpAgg?.lp_students || 0));
    const completed = Math.max(Number(agg?.completed_count || 0), Number(lpAgg?.lp_completed || 0));
    const totalSecs = Number(agg?.total_seconds || 0);
    const avgMins = students > 0 ? Math.round(totalSecs / students / 60) : 0;

    return {
      classNumber: num,
      title: classNames[num - 1],
      studentCount: students,
      completedCount: completed,
      averageMinutes: avgMins,
      totalVideoPlays: Number(agg?.total_plays || 0),
    };
  });

  const totalEnrolled = Number(entitlementsRow?.total_entitled || 0);
  const usersWithActivity = Number(sessionsAgg?.users_with_sessions || 0);
  const loggedInAtLeastOnce = Math.max(usersWithActivity, Number(loginsAgg?.users_with_login || 0));
  const neverLoggedIn = Math.max(0, totalEnrolled - loggedInAtLeastOnce);
  const totalActiveSeconds = Number(sessionsAgg?.total_active_seconds || 0);
  const totalActiveHours = Math.round((totalActiveSeconds / 3600) * 10) / 10;
  const avgMinsPerStudent =
    usersWithActivity > 0 ? Math.round((totalActiveSeconds / usersWithActivity / 60)) : 0;

  return {
    totalRegistrations: Number(totalIntents?.total || 0),
    confirmedPayments: Number(totalIntents?.total_approved || 0),
    pendingBankTransfers: Number(totalIntents?.pending_transfer || 0),
    pendingRegistrations: Number(totalIntents?.total_pending || 0),
    totalEnrolled,
    gatewayEnrolled: Number(totalIntents?.gateway || 0),
    transferEnrolled: Number(totalIntents?.transfer || 0),
    adminEnrolled: Number(entitlementsRow?.admin_grant || 0),
    activatedAccounts: totalEnrolled,
    neverLoggedIn,
    loggedInAtLeastOnce,
    recentlyActiveCount: Number(recentActiveRow?.recent_count || 0),
    suspendedCount: 0,
    totalCodesGenerated: Number(codesRow?.total_codes || 0),
    pendingCodes: Number(codesRow?.pending_codes || 0),
    redeemedCodes: Number(codesRow?.redeemed_codes || 0),
    revokedCodes: Number(codesRow?.revoked_codes || 0),
    totalActiveHours,
    averageActiveMinutesPerStudent: avgMinsPerStudent,
    classMetrics,
  };
}

/**
 * Consulta el perfil completo de un estudiante del taller para soporte y seguimiento.
 */
export function getPazStudentDetail(userId: string): PazStudentDetailView | null {
  const program = getProgramRowBySlug(PAZ_PROGRAM_SLUG);
  if (!program) return null;

  const user = prepare('SELECT * FROM users WHERE id = ?').get(userId) as
    | { id: string; display_name: string; email: string; created_at: string }
    | undefined;

  if (!user) return null;

  const intent = prepare('SELECT * FROM paz_payment_intents WHERE user_id = ? ORDER BY created_at DESC LIMIT 1').get(userId) as
    | Record<string, unknown>
    | undefined;

  const code = prepare('SELECT * FROM paz_access_codes WHERE user_id = ? ORDER BY created_at DESC LIMIT 1').get(userId) as
    | Record<string, unknown>
    | undefined;

  const sessionsRow = prepare(`
    SELECT
      COUNT(*) AS total_sessions,
      MIN(started_at) AS first_login,
      MAX(last_heartbeat_at) AS last_login,
      SUM(active_seconds) AS total_active_sec,
      SUM(video_seconds) AS total_video_sec
    FROM paz_student_sessions
    WHERE user_id = ? AND program_id = ?
  `).get(userId, program.id) as {
    total_sessions: number;
    first_login: string | null;
    last_login: string | null;
    total_active_sec: number;
    total_video_sec: number;
  };

  const classesProgress = [1, 2, 3, 4].map((num) => {
    const act = prepare(`
      SELECT
        SUM(active_seconds) AS active_sec,
        SUM(video_seconds) AS video_sec,
        MAX(completed) AS is_completed,
        MAX(last_active_at) AS last_active
      FROM paz_lesson_activity
      WHERE user_id = ? AND program_id = ? AND class_number = ?
    `).get(userId, program.id, num) as {
      active_sec: number;
      video_sec: number;
      is_completed: number;
      last_active: string | null;
    };

    const lpClass = prepare(`
      SELECT
        COUNT(cl.id) AS total_lessons,
        SUM(CASE WHEN lp.status = 'completed' THEN 1 ELSE 0 END) AS completed_lessons,
        MAX(lp.updated_at) AS last_lp_at
      FROM course_modules cm
      JOIN course_lessons cl ON cl.module_id = cm.id
      LEFT JOIN lesson_progress lp ON lp.lesson_id = cl.id AND lp.user_id = ?
      WHERE cm.program_id = ? AND cm.position = ?
    `).get(userId, program.id, num) as {
      total_lessons: number;
      completed_lessons: number;
      last_lp_at: string | null;
    };

    const completedViaProgress =
      Number(lpClass?.total_lessons || 0) > 0 &&
      Number(lpClass?.completed_lessons || 0) >= Number(lpClass?.total_lessons || 0);

    return {
      classNumber: num,
      activeMinutes: Math.round((Number(act?.active_sec || 0) / 60) * 10) / 10,
      videoMinutes: Math.round((Number(act?.video_sec || 0) / 60) * 10) / 10,
      completed: Boolean(act?.is_completed) || completedViaProgress,
      lastActiveAt: act?.last_active || lpClass?.last_lp_at || null,
    };
  });

  const completedClasses = classesProgress.filter((c) => c.completed).length;
  const overallPercent = Math.round((completedClasses / 4) * 100);

  return {
    userId: user.id,
    fullName: user.display_name,
    email: user.email,
    phone: intent?.buyer_phone ? String(intent.buyer_phone) : null,
    enrolledAt: intent?.created_at ? String(intent.created_at) : user.created_at,
    plan: intent?.plan ? String(intent.plan) : 'taller_oficial',
    paymentMethod: intent?.method ? String(intent.method) : (code ? 'bank_transfer' : 'admin_grant'),
    paymentStatus: intent?.status ? String(intent.status) : 'approved',
    activationMethod: code ? 'access_code_25' : (intent ? 'gateway_automatic' : 'admin_authorization'),
    activatedAt: code?.redeemed_at ? String(code.redeemed_at) : (intent?.reviewed_at ? String(intent.reviewed_at) : user.created_at),
    firstLoginAt: sessionsRow?.first_login || null,
    lastLoginAt: sessionsRow?.last_login || null,
    totalSessions: Number(sessionsRow?.total_sessions || 0),
    totalActiveMinutes: Math.round((Number(sessionsRow?.total_active_sec || 0) / 60) * 10) / 10,
    totalVideoMinutes: Math.round((Number(sessionsRow?.total_video_sec || 0) / 60) * 10) / 10,
    classesProgress,
    overallProgressPercent: overallPercent,
    isTest: Boolean(intent?.is_test || code?.is_test),
  };
}

export interface PazStudentStatisticsRow {
  id: string;
  userId: string | null;
  reference: string;
  fullName: string;
  email: string;
  phone: string | null;
  enrolledAt: string;
  plan: string;
  paymentMethod: 'payphone' | 'bank_transfer' | 'admin_grant';
  paymentMethodLabel: string;
  paymentStatus: 'approved' | 'pending' | 'rejected' | 'cancelled';
  amountUsd: number;
  transferReference: string | null;
  accessCodeStatus: string | null;
  totalSessions: number;
  totalActiveMinutes: number;
  totalVideoMinutes: number;
  completedClasses: number;
  overallProgressPercent: number;
  firstLoginAt: string | null;
  lastLoginAt: string | null;
  isTest: boolean;
}

export interface PazDailyEnrollmentPoint {
  date: string;
  label: string;
  total: number;
  approved: number;
  payphone: number;
  bankTransfer: number;
  revenueUsd: number;
}

export interface PazStatisticsSnapshot {
  generatedAt: string;
  includeTest: boolean;
  kpis: PazGeneralKpis;
  financialSummary: {
    confirmedRevenueUsd: number;
    pendingRevenueUsd: number;
    averageTicketUsd: number;
  };
  methodBreakdown: Array<{
    method: 'payphone' | 'bank_transfer' | 'admin_grant';
    label: string;
    count: number;
    approvedCount: number;
    revenueUsd: number;
    percentage: number;
  }>;
  statusBreakdown: Array<{
    status: 'approved' | 'pending' | 'rejected' | 'cancelled';
    label: string;
    count: number;
    percentage: number;
  }>;
  dailyEnrollments: PazDailyEnrollmentPoint[];
  progressDistribution: Array<{
    label: string;
    count: number;
    percentage: number;
  }>;
  students: PazStudentStatisticsRow[];
}

function formatShortDateEs(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  const months = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
  const monthIdx = Math.max(0, Math.min(11, Number(parts[1]) - 1));
  return `${Number(parts[2])} ${months[monthIdx]}`;
}

/**
 * Genera el snapshot completo de estadísticas del taller:
 * KPIs, desglose financiero, series temporales, métricas por clase y ficha de cada estudiante.
 */
export function getPazStatisticsSnapshot(options: { includeTest?: boolean } = {}): PazStatisticsSnapshot {
  const includeTest = Boolean(options.includeTest);
  const kpis = getPazGeneralKpis({ includeTest });
  const program = getProgramRowBySlug(PAZ_PROGRAM_SLUG);
  const programId = program?.id || '';
  const resourceId = program?.resource_id || '';
  const testFilter = includeTest ? '' : 'AND (is_test = 0 OR is_test IS NULL)';

  const intents = prepare(`
    SELECT
      id, reference, user_id, plan, method, amount_cents, status,
      buyer_name, buyer_email, buyer_phone, transfer_reference,
      is_test, created_at
    FROM paz_payment_intents
    WHERE 1=1 ${testFilter}
    ORDER BY created_at DESC
  `).all() as Array<{
    id: string;
    reference: string;
    user_id: string;
    plan: string;
    method: 'bank_transfer' | 'payphone';
    amount_cents: number;
    status: 'pending' | 'approved' | 'rejected' | 'cancelled';
    buyer_name: string;
    buyer_email: string;
    buyer_phone: string | null;
    transfer_reference: string | null;
    is_test: number | null;
    created_at: string;
  }>;

  const codesRows = prepare(`
    SELECT intent_id, user_id, status
    FROM paz_access_codes
    WHERE 1=1 ${testFilter}
    ORDER BY created_at DESC
  `).all() as Array<{ intent_id: string | null; user_id: string | null; status: string }>;

  const codeByIntent = new Map<string, string>();
  const codeByUser = new Map<string, string>();
  for (const c of codesRows) {
    if (c.intent_id && !codeByIntent.has(c.intent_id)) codeByIntent.set(c.intent_id, c.status);
    if (c.user_id && !codeByUser.has(c.user_id)) codeByUser.set(c.user_id, c.status);
  }

  const sessionRows = prepare(`
    SELECT
      user_id,
      COUNT(*) AS total_sessions,
      MIN(started_at) AS first_login,
      MAX(last_heartbeat_at) AS last_login,
      SUM(active_seconds) AS total_active_sec,
      SUM(video_seconds) AS total_video_sec
    FROM paz_student_sessions
    WHERE program_id = ? ${testFilter}
    GROUP BY user_id
  `).all(programId) as Array<{
    user_id: string;
    total_sessions: number;
    first_login: string | null;
    last_login: string | null;
    total_active_sec: number;
    total_video_sec: number;
  }>;

  const sessionByUser = new Map(sessionRows.map((s) => [s.user_id, s]));

  const authSessionRows = prepare(`
    SELECT
      user_id,
      MIN(created_at) AS first_auth,
      MAX(last_seen_at) AS last_auth
    FROM sessions
    GROUP BY user_id
  `).all() as Array<{
    user_id: string;
    first_auth: string | null;
    last_auth: string | null;
  }>;

  const authByUser = new Map(authSessionRows.map((s) => [s.user_id, s]));

  const lessonRows = prepare(`
    SELECT
      user_id,
      COUNT(DISTINCT CASE WHEN completed = 1 THEN class_number END) AS completed_classes,
      SUM(active_seconds) AS lesson_active_sec,
      SUM(video_seconds) AS lesson_video_sec,
      MAX(last_active_at) AS last_lesson_active
    FROM paz_lesson_activity
    WHERE program_id = ? ${testFilter}
    GROUP BY user_id
  `).all(programId) as Array<{
    user_id: string;
    completed_classes: number;
    lesson_active_sec: number;
    lesson_video_sec: number;
    last_lesson_active: string | null;
  }>;

  const lessonByUser = new Map(lessonRows.map((l) => [l.user_id, l]));

  const lpSummaryRows = prepare(`
    SELECT
      lp.user_id,
      COUNT(DISTINCT CASE WHEN lp.status = 'completed' THEN cm.position END) AS lp_completed_classes
    FROM lesson_progress lp
    JOIN course_lessons cl ON cl.id = lp.lesson_id
    JOIN course_modules cm ON cm.id = cl.module_id
    WHERE cm.program_id = ?
    GROUP BY lp.user_id
  `).all(programId) as Array<{
    user_id: string;
    lp_completed_classes: number;
  }>;
  const lpByUser = new Map(lpSummaryRows.map((r) => [r.user_id, r.lp_completed_classes]));

  const seenUserIds = new Set<string>();
  const students: PazStudentStatisticsRow[] = intents.map((intent) => {
    seenUserIds.add(intent.user_id);
    const sess = sessionByUser.get(intent.user_id);
    const less = lessonByUser.get(intent.user_id);
    const activeSec = Math.max(Number(sess?.total_active_sec || 0), Number(less?.lesson_active_sec || 0));
    const videoSec = Math.max(Number(sess?.total_video_sec || 0), Number(less?.lesson_video_sec || 0));
    const completedClasses = Math.min(
      4,
      Math.max(0, Number(less?.completed_classes || 0), Number(lpByUser.get(intent.user_id) || 0))
    );

    const auth = authByUser.get(intent.user_id);
    return {
      id: intent.id,
      userId: intent.user_id,
      reference: intent.reference,
      fullName: intent.buyer_name,
      email: intent.buyer_email,
      phone: intent.buyer_phone || null,
      enrolledAt: intent.created_at,
      plan: intent.plan,
      paymentMethod: intent.method,
      paymentMethodLabel: intent.method === 'payphone' ? 'PayPhone' : 'Transferencia Bancaria',
      paymentStatus: intent.status,
      amountUsd: Math.round((Number(intent.amount_cents || 0) / 100) * 100) / 100,
      transferReference: intent.transfer_reference || null,
      accessCodeStatus: codeByIntent.get(intent.id) || codeByUser.get(intent.user_id) || null,
      totalSessions: Number(sess?.total_sessions || 0),
      totalActiveMinutes: Math.round((activeSec / 60) * 10) / 10,
      totalVideoMinutes: Math.round((videoSec / 60) * 10) / 10,
      completedClasses,
      overallProgressPercent: Math.round((completedClasses / 4) * 100),
      firstLoginAt: sess?.first_login || auth?.first_auth || null,
      lastLoginAt: sess?.last_login || less?.last_lesson_active || auth?.last_auth || null,
      isTest: Boolean(intent.is_test),
    };
  });

  // Incluir usuarios con entitlement manual que no tengan paz_payment_intent
  if (resourceId) {
    const manualUsers = prepare(`
      SELECT u.id, u.display_name, u.email, e.created_at AS enrolled_at
      FROM entitlements e
      JOIN users u ON u.id = e.user_id
      WHERE e.resource_id = ? AND e.status = 'active' AND e.origin = 'manual_owner'
      ORDER BY e.created_at DESC
    `).all(resourceId) as Array<{
      id: string;
      display_name: string;
      email: string;
      enrolled_at: string;
    }>;

    for (const mu of manualUsers) {
      if (seenUserIds.has(mu.id)) continue;
      const sess = sessionByUser.get(mu.id);
      const less = lessonByUser.get(mu.id);
      const activeSec = Math.max(Number(sess?.total_active_sec || 0), Number(less?.lesson_active_sec || 0));
      const videoSec = Math.max(Number(sess?.total_video_sec || 0), Number(less?.lesson_video_sec || 0));
      const completedClasses = Math.min(
        4,
        Math.max(0, Number(less?.completed_classes || 0), Number(lpByUser.get(mu.id) || 0))
      );

      const auth = authByUser.get(mu.id);
      students.push({
        id: `ent_${mu.id}`,
        userId: mu.id,
        reference: 'ADMIN-GRANT',
        fullName: mu.display_name,
        email: mu.email,
        phone: null,
        enrolledAt: mu.enrolled_at,
        plan: 'taller_oficial',
        paymentMethod: 'admin_grant',
        paymentMethodLabel: 'Acceso Directo',
        paymentStatus: 'approved',
        amountUsd: 0,
        transferReference: null,
        accessCodeStatus: codeByUser.get(mu.id) || null,
        totalSessions: Number(sess?.total_sessions || 0),
        totalActiveMinutes: Math.round((activeSec / 60) * 10) / 10,
        totalVideoMinutes: Math.round((videoSec / 60) * 10) / 10,
        completedClasses,
        overallProgressPercent: Math.round((completedClasses / 4) * 100),
        firstLoginAt: sess?.first_login || auth?.first_auth || null,
        lastLoginAt: sess?.last_login || less?.last_lesson_active || auth?.last_auth || null,
        isTest: false,
      });
    }
  }

  // Resumen financiero
  let confirmedRevenueUsd = 0;
  let pendingRevenueUsd = 0;
  let approvedPaidCount = 0;

  for (const s of students) {
    if (s.paymentStatus === 'approved') {
      confirmedRevenueUsd += s.amountUsd;
      if (s.amountUsd > 0) approvedPaidCount += 1;
    } else if (s.paymentStatus === 'pending') {
      pendingRevenueUsd += s.amountUsd;
    }
  }
  confirmedRevenueUsd = Math.round(confirmedRevenueUsd * 100) / 100;
  pendingRevenueUsd = Math.round(pendingRevenueUsd * 100) / 100;
  const averageTicketUsd =
    approvedPaidCount > 0 ? Math.round((confirmedRevenueUsd / approvedPaidCount) * 100) / 100 : 0;

  // Desglose por medio de pago
  const totalStudentsCount = students.length || 1;
  const methods: Array<{ method: 'payphone' | 'bank_transfer' | 'admin_grant'; label: string }> = [
    { method: 'payphone', label: 'PayPhone (Tarjeta / En línea)' },
    { method: 'bank_transfer', label: 'Transferencia Bancaria' },
    { method: 'admin_grant', label: 'Acceso Directo / Admin' },
  ];
  const methodBreakdown = methods.map((m) => {
    const matching = students.filter((s) => s.paymentMethod === m.method);
    const approved = matching.filter((s) => s.paymentStatus === 'approved');
    const revenueUsd = Math.round(approved.reduce((acc, s) => acc + s.amountUsd, 0) * 100) / 100;
    return {
      method: m.method,
      label: m.label,
      count: matching.length,
      approvedCount: approved.length,
      revenueUsd,
      percentage: students.length > 0 ? Math.round((matching.length / totalStudentsCount) * 100) : 0,
    };
  });

  // Desglose por estado
  const statuses: Array<{ status: 'approved' | 'pending' | 'rejected' | 'cancelled'; label: string }> = [
    { status: 'approved', label: 'Confirmados' },
    { status: 'pending', label: 'Pendientes' },
    { status: 'rejected', label: 'Rechazados' },
    { status: 'cancelled', label: 'Cancelados' },
  ];
  const statusBreakdown = statuses.map((st) => {
    const count = students.filter((s) => s.paymentStatus === st.status).length;
    return {
      status: st.status,
      label: st.label,
      count,
      percentage: students.length > 0 ? Math.round((count / totalStudentsCount) * 100) : 0,
    };
  });

  // Serie diaria de inscripciones (excluye intentos cancelados)
  const dailyMap = new Map<string, PazDailyEnrollmentPoint>();
  for (const s of students) {
    if (s.paymentStatus === 'cancelled') continue;
    const dateKey = (s.enrolledAt || '').slice(0, 10);
    if (!dateKey) continue;
    const existing = dailyMap.get(dateKey) || {
      date: dateKey,
      label: formatShortDateEs(dateKey),
      total: 0,
      approved: 0,
      payphone: 0,
      bankTransfer: 0,
      revenueUsd: 0,
    };
    existing.total += 1;
    if (s.paymentStatus === 'approved') {
      existing.approved += 1;
      existing.revenueUsd = Math.round((existing.revenueUsd + s.amountUsd) * 100) / 100;
    }
    if (s.paymentMethod === 'payphone') existing.payphone += 1;
    if (s.paymentMethod === 'bank_transfer') existing.bankTransfer += 1;
    dailyMap.set(dateKey, existing);
  }
  const dailyEnrollments = Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date));

  // Distribución de progreso académico (solo estudiantes aprobados únicos)
  const approvedByUser = new Map<string, PazStudentStatisticsRow>();
  for (const s of students) {
    if (s.paymentStatus !== 'approved') continue;
    const key = s.userId || s.email;
    if (!approvedByUser.has(key)) approvedByUser.set(key, s);
  }
  const approvedStudents = Array.from(approvedByUser.values());
  const approvedDenominator = approvedStudents.length || 1;
  const p0 = approvedStudents.filter((s) => s.completedClasses === 0).length;
  const p12 = approvedStudents.filter((s) => s.completedClasses >= 1 && s.completedClasses <= 2).length;
  const p3 = approvedStudents.filter((s) => s.completedClasses === 3).length;
  const p4 = approvedStudents.filter((s) => s.completedClasses >= 4).length;

  const progressDistribution = [
    { label: 'Sin iniciar (0 clases)', count: p0, percentage: approvedStudents.length > 0 ? Math.round((p0 / approvedDenominator) * 100) : 0 },
    { label: 'En progreso (1–2 clases)', count: p12, percentage: approvedStudents.length > 0 ? Math.round((p12 / approvedDenominator) * 100) : 0 },
    { label: 'Avanzado (3 clases)', count: p3, percentage: approvedStudents.length > 0 ? Math.round((p3 / approvedDenominator) * 100) : 0 },
    { label: 'Completado (4/4)', count: p4, percentage: approvedStudents.length > 0 ? Math.round((p4 / approvedDenominator) * 100) : 0 },
  ];

  return {
    generatedAt: nowIso(),
    includeTest,
    kpis,
    financialSummary: {
      confirmedRevenueUsd,
      pendingRevenueUsd,
      averageTicketUsd,
    },
    methodBreakdown,
    statusBreakdown,
    dailyEnrollments,
    progressDistribution,
    students,
  };
}
