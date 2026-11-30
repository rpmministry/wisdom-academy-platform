'use client';

import React, { useMemo, useState } from 'react';
import { WisdomIcon } from '@/components/ui/WisdomIcon';
import { apiFetch, errorMessage } from '@/lib/api/client';
import { generatePazStatisticsPdf } from '@/lib/paz-en-la-mesa/pdfReportGenerator';
import type {
  PazStatisticsSnapshot,
  PazStudentStatisticsRow,
} from '@/server/domain/pazAnalytics';

interface PazStatisticsPanelProps {
  statistics: PazStatisticsSnapshot | null;
  includeTest: boolean;
  onRefresh: () => Promise<void>;
  onSelectStudent?: (userId: string) => void;
}

const STATUS_META: Record<string, { label: string; bg: string; color: string; dot: string }> = {
  approved: { label: 'Confirmado', bg: 'rgba(22, 163, 74, 0.12)', color: '#15803d', dot: '#16a34a' },
  pending: { label: 'Pendiente', bg: 'rgba(217, 119, 6, 0.12)', color: '#b45309', dot: '#d97706' },
  rejected: { label: 'Rechazado', bg: 'rgba(185, 28, 28, 0.12)', color: '#b91c1c', dot: '#dc2626' },
  cancelled: { label: 'Cancelado', bg: 'rgba(107, 114, 128, 0.12)', color: '#4b5563', dot: '#6b7280' },
};

const METHOD_META: Record<string, { label: string; color: string; bg: string }> = {
  payphone: { label: 'PayPhone', color: '#1d4ed8', bg: 'rgba(37, 99, 235, 0.11)' },
  bank_transfer: { label: 'Transferencia', color: '#8f4e38', bg: 'rgba(143, 78, 56, 0.12)' },
  admin_grant: { label: 'Acceso Directo', color: '#4f6243', bg: 'rgba(79, 98, 67, 0.12)' },
};

function formatStudyMinutes(minutes: number): string {
  if (!minutes || minutes <= 0) return '0 min';
  if (minutes < 60) return `${Math.round(minutes)} min`;
  const hrs = Math.floor(minutes / 60);
  const mins = Math.round(minutes % 60);
  return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
}

function formatDateEs(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString('es-EC', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  });
}

function formatTimeEs(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('es-EC', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function PazStatisticsPanel({
  statistics,
  includeTest,
  onRefresh,
  onSelectStudent,
}: PazStatisticsPanelProps) {
  const [search, setSearch] = useState('');
  const [methodFilter, setMethodFilter] = useState<'all' | 'payphone' | 'bank_transfer' | 'admin_grant'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'approved' | 'pending' | 'rejected' | 'cancelled'>('all');
  const [exportingPdf, setExportingPdf] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [hoveredDayIndex, setHoveredDayIndex] = useState<number | null>(null);

  const filteredStudents = useMemo(() => {
    if (!statistics) return [];
    const q = search.trim().toLowerCase();
    return statistics.students.filter((st) => {
      if (methodFilter !== 'all' && st.paymentMethod !== methodFilter) return false;
      if (statusFilter !== 'all' && st.paymentStatus !== statusFilter) return false;
      if (!q) return true;
      return (
        st.fullName.toLowerCase().includes(q) ||
        st.email.toLowerCase().includes(q) ||
        (st.phone || '').toLowerCase().includes(q) ||
        st.reference.toLowerCase().includes(q) ||
        (st.transferReference || '').toLowerCase().includes(q)
      );
    });
  }, [statistics, search, methodFilter, statusFilter]);

  const handleDownloadPdf = async () => {
    setExportingPdf(true);
    setPdfError(null);
    try {
      // Siempre consultamos el snapshot más reciente para garantizar datos actualizados al segundo
      const fresh = await apiFetch<{ statistics: PazStatisticsSnapshot }>(
        `/api/paz/analytics?view=statistics&includeTest=${includeTest ? '1' : '0'}`
      );
      generatePazStatisticsPdf(fresh.statistics);
    } catch (err: unknown) {
      setPdfError(errorMessage(err));
    } finally {
      setExportingPdf(false);
    }
  };

  if (!statistics) {
    return (
      <div className="paz-stats-empty">
        <WisdomIcon name="activity" size={28} color="primary" />
        <p>Cargando estadísticas en tiempo real del taller...</p>
      </div>
    );
  }

  const { kpis, financialSummary, methodBreakdown, dailyEnrollments, progressDistribution } = statistics;
  const recentDays = dailyEnrollments.slice(-14);
  const maxDayTotal = Math.max(1, ...recentDays.map((d) => d.total));

  // Donut chart math (SVG r=42, circumference = 2 * PI * 42 = 263.89)
  const totalMethodCount = methodBreakdown.reduce((acc, m) => acc + m.count, 0);
  const radius = 42;
  const circumference = 2 * Math.PI * radius;
  let cumulativeOffset = 0;
  const donutSegments = methodBreakdown
    .filter((m) => m.count > 0)
    .map((m) => {
      const fraction = totalMethodCount > 0 ? m.count / totalMethodCount : 0;
      const strokeLength = fraction * circumference;
      const segment = {
        ...m,
        strokeDasharray: `${strokeLength} ${circumference - strokeLength}`,
        strokeDashoffset: -cumulativeOffset,
        strokeColor:
          m.method === 'payphone' ? '#2563eb' : m.method === 'bank_transfer' ? '#8f4e38' : '#4f6243',
      };
      cumulativeOffset += strokeLength;
      return segment;
    });

  const maxClassStudents = Math.max(
    1,
    ...kpis.classMetrics.map((c) => Math.max(c.studentCount, c.completedCount))
  );

  const activationRate =
    kpis.totalEnrolled > 0 ? Math.round((kpis.loggedInAtLeastOnce / kpis.totalEnrolled) * 100) : 0;

  return (
    <div className="paz-stats-root">
      {/* Barra superior de acciones y estado en vivo */}
      <div className="paz-stats-topbar">
        <div className="paz-stats-live-badge">
          <span className="paz-stats-live-dot" aria-hidden="true" />
          <div>
            <strong>Analítica en tiempo real</strong>
            <span>
              Actualizado: {formatDateEs(statistics.generatedAt)} {formatTimeEs(statistics.generatedAt)} ·{' '}
              {statistics.students.length} registros
            </span>
          </div>
        </div>

        <div className="paz-stats-actions">
          <button
            type="button"
            onClick={() => void onRefresh()}
            className="paz-btn paz-btn--ghost paz-btn--small"
          >
            <WisdomIcon name="refresh" size={14} /> Sincronizar
          </button>
          <a href="/api/paz/payments/export" className="paz-btn paz-btn--olive paz-btn--small">
            <WisdomIcon name="file-text" size={14} /> Exportar CSV
          </a>
          <button
            type="button"
            onClick={() => void handleDownloadPdf()}
            disabled={exportingPdf}
            className="paz-btn paz-btn--primary paz-btn--small paz-stats-pdf-btn"
          >
            <WisdomIcon name="download" size={15} />
            {exportingPdf ? 'Generando PDF...' : 'Descargar Reporte PDF'}
          </button>
        </div>
      </div>

      {pdfError && (
        <div className="paz-stats-alert">
          No se pudo generar el PDF: {pdfError}
        </div>
      )}

      {/* Fila de 6 KPIs Ejecutivos */}
      <div className="paz-stats-kpi-grid">
        <article className="paz-stats-kpi-card" style={{ '--kpi-accent': '#2b2927' } as React.CSSProperties}>
          <div className="paz-stats-kpi-head">
            <span>Total inscritos</span>
            <WisdomIcon name="users" size={16} />
          </div>
          <strong className="paz-stats-kpi-value">{kpis.totalRegistrations}</strong>
          <small>{kpis.totalEnrolled} con acceso habilitado</small>
        </article>

        <article className="paz-stats-kpi-card" style={{ '--kpi-accent': '#16a34a' } as React.CSSProperties}>
          <div className="paz-stats-kpi-head">
            <span>Pagos confirmados</span>
            <WisdomIcon name="check" size={16} />
          </div>
          <strong className="paz-stats-kpi-value" style={{ color: '#16a34a' }}>
            {kpis.confirmedPayments}
          </strong>
          <small>
            {kpis.gatewayEnrolled} PayPhone · {kpis.transferEnrolled} Transf.
          </small>
        </article>

        <article className="paz-stats-kpi-card" style={{ '--kpi-accent': '#8f4e38' } as React.CSSProperties}>
          <div className="paz-stats-kpi-head">
            <span>Recaudación confirmada</span>
            <WisdomIcon name="credit-card" size={16} />
          </div>
          <strong className="paz-stats-kpi-value" style={{ color: 'var(--paz-accent-text, #8f4e38)' }}>
            ${financialSummary.confirmedRevenueUsd.toFixed(2)}
          </strong>
          <small>Ticket prom.: ${financialSummary.averageTicketUsd.toFixed(2)} USD</small>
        </article>

        <article className="paz-stats-kpi-card" style={{ '--kpi-accent': '#d97706' } as React.CSSProperties}>
          <div className="paz-stats-kpi-head">
            <span>Por verificar</span>
            <WisdomIcon name="receipt" size={16} />
          </div>
          <strong className="paz-stats-kpi-value" style={{ color: '#d97706' }}>
            {kpis.pendingBankTransfers}
          </strong>
          <small>${financialSummary.pendingRevenueUsd.toFixed(2)} USD pendientes</small>
        </article>

        <article className="paz-stats-kpi-card" style={{ '--kpi-accent': '#2563eb' } as React.CSSProperties}>
          <div className="paz-stats-kpi-head">
            <span>Tiempo total estudiado</span>
            <WisdomIcon name="clock" size={16} />
          </div>
          <strong className="paz-stats-kpi-value" style={{ color: '#2563eb' }}>
            {kpis.totalActiveHours} h
          </strong>
          <small>Prom. {kpis.averageActiveMinutesPerStudent} min por estudiante</small>
        </article>

        <article className="paz-stats-kpi-card" style={{ '--kpi-accent': '#4f6243' } as React.CSSProperties}>
          <div className="paz-stats-kpi-head">
            <span>Tasa de ingreso al aula</span>
            <WisdomIcon name="activity" size={16} />
          </div>
          <strong className="paz-stats-kpi-value" style={{ color: '#4f6243' }}>
            {activationRate}%
          </strong>
          <small>
            {kpis.loggedInAtLeastOnce} en aula · {kpis.recentlyActiveCount} activos 48h
          </small>
        </article>
      </div>

      {/* Grid 2x2 de Gráficos Profesionales */}
      <div className="paz-stats-charts-grid">
        {/* Gráfico 1: Evolución Diaria de Inscripciones */}
        <section className="paz-stats-card">
          <div className="paz-stats-card-head">
            <div>
              <h3>Evolución de Inscripciones</h3>
              <p>Últimos {recentDays.length || 0} días con actividad (PayPhone vs Transferencia)</p>
            </div>
            <div className="paz-stats-legend-inline">
              <span><i style={{ background: '#2563eb' }} /> PayPhone</span>
              <span><i style={{ background: '#8f4e38' }} /> Transf.</span>
            </div>
          </div>

          {recentDays.length === 0 ? (
            <div className="paz-stats-chart-empty">Sin inscripciones registradas todavía.</div>
          ) : (
            <div className="paz-stats-svg-wrap">
              <svg viewBox="0 0 520 200" className="paz-stats-svg" role="img" aria-label="Gráfico de inscripciones diarias">
                {[0, 1, 2, 3].map((step) => {
                  const yPos = 160 - (step * 125) / 3;
                  const val = Math.round((maxDayTotal * step) / 3);
                  return (
                    <g key={step}>
                      <line x1="36" y1={yPos} x2="505" y2={yPos} stroke="var(--paz-card-border, #e4dacb)" strokeDasharray="3 3" />
                      <text x="28" y={yPos + 4} textAnchor="end" fontSize="10" fill="var(--paz-muted, #66615b)">
                        {val}
                      </text>
                    </g>
                  );
                })}

                {recentDays.map((d, idx) => {
                  const plotW = 465;
                  const slotW = plotW / recentDays.length;
                  const barW = Math.min(24, slotW * 0.58);
                  const bx = 38 + idx * slotW + (slotW - barW) / 2;
                  const totalH = (d.total / maxDayTotal) * 125;
                  const payphoneH = (d.payphone / maxDayTotal) * 125;
                  const transferH = Math.max(0, totalH - payphoneH);

                  return (
                    <g
                      key={d.date}
                      onMouseEnter={() => setHoveredDayIndex(idx)}
                      onMouseLeave={() => setHoveredDayIndex(null)}
                      style={{ cursor: 'pointer' }}
                    >
                      {transferH > 0 && (
                        <rect
                          x={bx}
                          y={160 - transferH}
                          width={barW}
                          height={transferH}
                          rx={payphoneH > 0 ? 0 : 4}
                          fill="#8f4e38"
                          opacity={hoveredDayIndex === null || hoveredDayIndex === idx ? 1 : 0.45}
                        />
                      )}
                      {payphoneH > 0 && (
                        <rect
                          x={bx}
                          y={160 - transferH - payphoneH}
                          width={barW}
                          height={payphoneH}
                          rx="4"
                          fill="#2563eb"
                          opacity={hoveredDayIndex === null || hoveredDayIndex === idx ? 1 : 0.45}
                        />
                      )}
                      <text
                        x={bx + barW / 2}
                        y={154 - totalH}
                        textAnchor="middle"
                        fontSize="10"
                        fontWeight="700"
                        fill="var(--paz-ink, #2b2927)"
                      >
                        {d.total}
                      </text>
                      <text
                        x={bx + barW / 2}
                        y="178"
                        textAnchor="middle"
                        fontSize="9.5"
                        fill="var(--paz-muted, #66615b)"
                      >
                        {d.label}
                      </text>
                    </g>
                  );
                })}
              </svg>

              {hoveredDayIndex !== null && recentDays[hoveredDayIndex] && (
                <div className="paz-stats-tooltip">
                  <strong>{recentDays[hoveredDayIndex].label}</strong> ·{' '}
                  {recentDays[hoveredDayIndex].total} insc. ({recentDays[hoveredDayIndex].payphone} PayPhone,{' '}
                  {recentDays[hoveredDayIndex].bankTransfer} Transf.) ·{' '}
                  <strong>${recentDays[hoveredDayIndex].revenueUsd.toFixed(2)} USD</strong>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Gráfico 2: Donut de Medios de Pago */}
        <section className="paz-stats-card">
          <div className="paz-stats-card-head">
            <div>
              <h3>Medios de Pago y Recaudación</h3>
              <p>Distribución entre PayPhone, Transferencia Bancaria y Acceso Directo</p>
            </div>
          </div>

          <div className="paz-stats-donut-layout">
            <div className="paz-stats-donut-box">
              <svg viewBox="0 0 110 110" className="paz-stats-donut-svg" role="img" aria-label="Distribución por medio de pago">
                <circle
                  cx="55"
                  cy="55"
                  r={radius}
                  fill="none"
                  stroke="var(--paz-card-alt, #f3efe8)"
                  strokeWidth="14"
                />
                {donutSegments.map((seg) => (
                  <circle
                    key={seg.method}
                    cx="55"
                    cy="55"
                    r={radius}
                    fill="none"
                    stroke={seg.strokeColor}
                    strokeWidth="14"
                    strokeDasharray={seg.strokeDasharray}
                    strokeDashoffset={seg.strokeDashoffset}
                    transform="rotate(-90 55 55)"
                  />
                ))}
              </svg>
              <div className="paz-stats-donut-center">
                <strong>{totalMethodCount}</strong>
                <span>Total</span>
              </div>
            </div>

            <div className="paz-stats-method-list">
              {methodBreakdown.map((m) => {
                const color =
                  m.method === 'payphone' ? '#2563eb' : m.method === 'bank_transfer' ? '#8f4e38' : '#4f6243';
                return (
                  <div key={m.method} className="paz-stats-method-row">
                    <div className="paz-stats-method-top">
                      <span className="paz-stats-method-name">
                        <i style={{ background: color }} /> {m.label}
                      </span>
                      <strong>
                        {m.count} ({m.percentage}%)
                      </strong>
                    </div>
                    <div className="paz-stats-bar-track">
                      <div
                        className="paz-stats-bar-fill"
                        style={{ width: `${m.percentage}%`, background: color }}
                      />
                    </div>
                    <small>
                      {m.approvedCount} confirmados · ${m.revenueUsd.toFixed(2)} USD
                    </small>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Gráfico 3: Participación y Finalización por Clase */}
        <section className="paz-stats-card">
          <div className="paz-stats-card-head">
            <div>
              <h3>Participación por Clase (Clases 1–4)</h3>
              <p>Comparativa de alumnos que ingresaron vs. completaron cada clase</p>
            </div>
            <div className="paz-stats-legend-inline">
              <span><i style={{ background: '#2563eb' }} /> Ingresaron</span>
              <span><i style={{ background: '#16a34a' }} /> Completaron</span>
            </div>
          </div>

          <div className="paz-stats-class-bars">
            {kpis.classMetrics.map((cm) => {
              const wIn = Math.round((cm.studentCount / maxClassStudents) * 100);
              const wComp = Math.round((cm.completedCount / maxClassStudents) * 100);
              return (
                <div key={cm.classNumber} className="paz-stats-class-row">
                  <div className="paz-stats-class-meta">
                    <strong>{cm.title}</strong>
                    <span>
                      {cm.averageMinutes} min prom. · {cm.totalVideoPlays} plays
                    </span>
                  </div>
                  <div className="paz-stats-dual-bars">
                    <div className="paz-stats-dual-line">
                      <div className="paz-stats-bar-track">
                        <div className="paz-stats-bar-fill" style={{ width: `${wIn}%`, background: '#2563eb' }} />
                      </div>
                      <span className="paz-stats-num">{cm.studentCount}</span>
                    </div>
                    <div className="paz-stats-dual-line">
                      <div className="paz-stats-bar-track">
                        <div className="paz-stats-bar-fill" style={{ width: `${wComp}%`, background: '#16a34a' }} />
                      </div>
                      <span className="paz-stats-num">{cm.completedCount}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Gráfico 4: Distribución de Avance Académico */}
        <section className="paz-stats-card">
          <div className="paz-stats-card-head">
            <div>
              <h3>Distribución de Avance Académico</h3>
              <p>Progreso acumulado de estudiantes con acceso confirmado</p>
            </div>
          </div>

          <div className="paz-stats-progress-list">
            {progressDistribution.map((p, idx) => {
              const palette = ['#9ca3af', '#d97706', '#2563eb', '#16a34a'];
              const barColor = palette[idx % palette.length];
              return (
                <div key={p.label} className="paz-stats-progress-row">
                  <div className="paz-stats-method-top">
                    <span>{p.label}</span>
                    <strong>
                      {p.count} alumnos ({p.percentage}%)
                    </strong>
                  </div>
                  <div className="paz-stats-bar-track">
                    <div
                      className="paz-stats-bar-fill"
                      style={{ width: `${p.percentage}%`, background: barColor }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {/* Tabla Completa de Estudiantes */}
      <section className="paz-stats-table-section">
        <div className="paz-stats-table-header">
          <div>
            <h3>Detalle Completo de Estudiantes e Inscripciones ({filteredStudents.length})</h3>
            <p>
              Nombre, correo, teléfono, fecha de inscripción, medio de pago, tiempo estudiado y progreso en tiempo real.
            </p>
          </div>
        </div>

        <div className="paz-crm-filters" style={{ marginBottom: '1rem' }}>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por nombre, correo, teléfono o referencia..."
            className="paz-crm-input"
          />
          <select
            value={methodFilter}
            onChange={(e) => setMethodFilter(e.target.value as typeof methodFilter)}
            className="paz-crm-input"
          >
            <option value="all">Todos los medios de pago</option>
            <option value="payphone">PayPhone</option>
            <option value="bank_transfer">Transferencia Bancaria</option>
            <option value="admin_grant">Acceso Directo</option>
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
            className="paz-crm-input"
          >
            <option value="all">Todos los estados</option>
            <option value="approved">Confirmados</option>
            <option value="pending">Pendientes</option>
            <option value="rejected">Rechazados</option>
            <option value="cancelled">Cancelados</option>
          </select>
        </div>

        {/* Vista Escritorio */}
        <div className="paz-crm-table-wrap">
          <table className="paz-stats-table">
            <thead>
              <tr>
                <th>Estudiante</th>
                <th>Contacto (Correo / Tel.)</th>
                <th>Inscripción</th>
                <th>Medio de Pago</th>
                <th>Estado / Monto</th>
                <th>Tiempo Estudiado</th>
                <th>Progreso</th>
                <th style={{ textAlign: 'right' }}>Ficha</th>
              </tr>
            </thead>
            <tbody>
              {filteredStudents.length === 0 ? (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', padding: '2rem', color: 'var(--paz-muted)' }}>
                    No hay estudiantes que coincidan con los filtros seleccionados.
                  </td>
                </tr>
              ) : (
                filteredStudents.map((st: PazStudentStatisticsRow) => {
                  const stMeta = STATUS_META[st.paymentStatus] || STATUS_META.pending;
                  const mMeta = METHOD_META[st.paymentMethod] || METHOD_META.bank_transfer;
                  return (
                    <tr key={st.id}>
                      <td>
                        <div className="paz-stats-student-name">
                          <strong>{st.fullName}</strong>
                          <code>{st.reference}</code>
                        </div>
                      </td>
                      <td>
                        <div className="paz-stats-contact">
                          <span>{st.email}</span>
                          <small>{st.phone || 'Sin teléfono'}</small>
                        </div>
                      </td>
                      <td>
                        <div className="paz-stats-date">
                          <span>{formatDateEs(st.enrolledAt)}</span>
                          <small>{formatTimeEs(st.enrolledAt)}</small>
                        </div>
                      </td>
                      <td>
                        <span
                          className="paz-stats-pill"
                          style={{ background: mMeta.bg, color: mMeta.color }}
                        >
                          {mMeta.label}
                        </span>
                        {st.transferReference && (
                          <small style={{ display: 'block', marginTop: '0.2rem', color: 'var(--paz-muted)' }}>
                            Ref: {st.transferReference}
                          </small>
                        )}
                      </td>
                      <td>
                        <div style={{ display: 'grid', gap: '0.2rem' }}>
                          <span
                            className="paz-stats-pill"
                            style={{ background: stMeta.bg, color: stMeta.color }}
                          >
                            <i style={{ background: stMeta.dot }} /> {stMeta.label}
                          </span>
                          <strong style={{ fontSize: '0.82rem', fontVariantNumeric: 'tabular-nums' }}>
                            ${st.amountUsd.toFixed(2)} USD
                          </strong>
                        </div>
                      </td>
                      <td>
                        <div className="paz-stats-study">
                          <strong>{formatStudyMinutes(st.totalActiveMinutes)}</strong>
                          <small>
                            {st.totalSessions} ses. · {formatStudyMinutes(st.totalVideoMinutes)} video
                          </small>
                        </div>
                      </td>
                      <td>
                        <div className="paz-stats-progress-cell">
                          <div className="paz-stats-progress-top">
                            <strong>{st.overallProgressPercent}%</strong>
                            <small>{st.completedClasses}/4 clases</small>
                          </div>
                          <div className="paz-stats-bar-track" style={{ height: '6px' }}>
                            <div
                              className="paz-stats-bar-fill"
                              style={{
                                width: `${st.overallProgressPercent}%`,
                                background: st.overallProgressPercent === 100 ? '#16a34a' : '#8f4e38',
                              }}
                            />
                          </div>
                          <small style={{ color: 'var(--paz-muted)', fontSize: '0.7rem' }}>
                            {st.lastLoginAt ? `Último acceso: ${formatDateEs(st.lastLoginAt)}` : 'Aún no ingresa'}
                          </small>
                        </div>
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        {st.userId && onSelectStudent ? (
                          <button
                            type="button"
                            onClick={() => onSelectStudent(st.userId!)}
                            className="paz-btn paz-btn--ghost paz-btn--small"
                          >
                            Ver ficha
                          </button>
                        ) : (
                          <span style={{ fontSize: '0.76rem', color: 'var(--paz-muted)' }}>—</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Vista Móvil */}
        <div className="paz-crm-mobile-list">
          {filteredStudents.map((st) => {
            const stMeta = STATUS_META[st.paymentStatus] || STATUS_META.pending;
            const mMeta = METHOD_META[st.paymentMethod] || METHOD_META.bank_transfer;
            return (
              <article key={st.id} className="paz-crm-mobile-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem' }}>
                  <div>
                    <strong style={{ fontSize: '0.96rem', display: 'block' }}>{st.fullName}</strong>
                    <small style={{ color: 'var(--paz-muted)' }}>{st.email}</small>
                    <small style={{ display: 'block', color: 'var(--paz-muted)' }}>{st.phone || 'Sin teléfono'}</small>
                  </div>
                  <span className="paz-stats-pill" style={{ background: stMeta.bg, color: stMeta.color }}>
                    {stMeta.label}
                  </span>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem', fontSize: '0.8rem' }}>
                  <div>
                    <small style={{ color: 'var(--paz-muted)', display: 'block' }}>Medio / Monto</small>
                    <strong>{mMeta.label} · ${st.amountUsd.toFixed(2)}</strong>
                  </div>
                  <div>
                    <small style={{ color: 'var(--paz-muted)', display: 'block' }}>Inscripción</small>
                    <strong>{formatDateEs(st.enrolledAt)}</strong>
                  </div>
                  <div>
                    <small style={{ color: 'var(--paz-muted)', display: 'block' }}>Tiempo estudiado</small>
                    <strong>{formatStudyMinutes(st.totalActiveMinutes)} ({st.totalSessions} ses.)</strong>
                  </div>
                  <div>
                    <small style={{ color: 'var(--paz-muted)', display: 'block' }}>Progreso</small>
                    <strong>{st.overallProgressPercent}% ({st.completedClasses}/4 clases)</strong>
                  </div>
                </div>

                {st.userId && onSelectStudent && (
                  <button
                    type="button"
                    onClick={() => onSelectStudent(st.userId!)}
                    className="paz-btn paz-btn--ghost paz-btn--small"
                    style={{ justifyContent: 'center' }}
                  >
                    Ver ficha completa
                  </button>
                )}
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
