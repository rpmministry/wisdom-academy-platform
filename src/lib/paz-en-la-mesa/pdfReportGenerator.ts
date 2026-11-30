import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { PazStatisticsSnapshot } from '@/server/domain/pazAnalytics';

const COLORS = {
  terracotta: [143, 78, 56] as [number, number, number],
  espresso: [43, 41, 39] as [number, number, number],
  gold: [197, 160, 89] as [number, number, number],
  olive: [79, 98, 67] as [number, number, number],
  emerald: [22, 163, 74] as [number, number, number],
  amber: [217, 119, 6] as [number, number, number],
  blue: [37, 99, 235] as [number, number, number],
  crimson: [185, 28, 28] as [number, number, number],
  slate: [102, 97, 91] as [number, number, number],
  paper: [250, 248, 245] as [number, number, number],
  border: [228, 218, 203] as [number, number, number],
  white: [255, 255, 255] as [number, number, number],
};

function formatDateTimeEs(iso: string | null): string {
  if (!iso) return 'Sin registro';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('es-EC', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatDateShortEs(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString('es-EC', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  });
}

function formatStudyTime(minutes: number): string {
  if (!minutes || minutes <= 0) return '0 min';
  if (minutes < 60) return `${Math.round(minutes)} min`;
  const hrs = Math.floor(minutes / 60);
  const mins = Math.round(minutes % 60);
  return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
}

function statusLabelEs(status: string): string {
  switch (status) {
    case 'approved':
      return 'Confirmado';
    case 'pending':
      return 'Pendiente';
    case 'rejected':
      return 'Rechazado';
    case 'cancelled':
      return 'Cancelado';
    default:
      return status;
  }
}

export function generatePazStatisticsPdf(snapshot: PazStatisticsSnapshot): void {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;

  // ============================================================================
  // PÁGINA 1: PORTADA EJECUTIVA, KPIs Y GRÁFICOS PRINCIPALES
  // ============================================================================

  // Banner superior institucional
  doc.setFillColor(...COLORS.espresso);
  doc.rect(0, 0, pageWidth, 38, 'F');
  doc.setFillColor(...COLORS.terracotta);
  doc.rect(0, 35, pageWidth, 3, 'F');

  doc.setTextColor(...COLORS.gold);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('WISDOM ACADEMY · REPORTE EJECUTIVO EN TIEMPO REAL', margin, 11);

  doc.setTextColor(...COLORS.white);
  doc.setFontSize(17);
  doc.text('Paz en la mesa · Estadísticas del Taller', margin, 20.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(225, 218, 208);
  const generatedLabel = `Generado: ${formatDateTimeEs(snapshot.generatedAt)}   |   Alcance: ${
    snapshot.includeTest ? 'Incluye cuentas de prueba' : 'Solo registros reales'
  }   |   Total registros: ${snapshot.students.length}`;
  doc.text(generatedLabel, margin, 29);

  let y = 46;

  // Sección: Indicadores Clave (6 tarjetas en 3x2)
  doc.setTextColor(...COLORS.espresso);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('1. Resumen Ejecutivo de Indicadores (KPIs)', margin, y);
  y += 4;

  const kpiCards = [
    {
      label: 'TOTAL INSCRITOS',
      value: String(snapshot.kpis.totalRegistrations),
      sub: `${snapshot.kpis.totalEnrolled} con acceso activo`,
      accent: COLORS.espresso,
    },
    {
      label: 'PAGOS CONFIRMADOS',
      value: String(snapshot.kpis.confirmedPayments),
      sub: `${snapshot.kpis.gatewayEnrolled} PayPhone · ${snapshot.kpis.transferEnrolled} Transf.`,
      accent: COLORS.emerald,
    },
    {
      label: 'RECAUDACIÓN CONFIRMADA',
      value: `$${snapshot.financialSummary.confirmedRevenueUsd.toFixed(2)}`,
      sub: `Ticket prom.: $${snapshot.financialSummary.averageTicketUsd.toFixed(2)} USD`,
      accent: COLORS.terracotta,
    },
    {
      label: 'PENDIENTES VERIFICACIÓN',
      value: String(snapshot.kpis.pendingBankTransfers),
      sub: `$${snapshot.financialSummary.pendingRevenueUsd.toFixed(2)} USD por confirmar`,
      accent: COLORS.amber,
    },
    {
      label: 'TIEMPO TOTAL ESTUDIADO',
      value: `${snapshot.kpis.totalActiveHours} h`,
      sub: `Prom. ${snapshot.kpis.averageActiveMinutesPerStudent} min / alumno`,
      accent: COLORS.blue,
    },
    {
      label: 'PARTICIPACIÓN EN AULA',
      value: `${snapshot.kpis.loggedInAtLeastOnce}/${snapshot.kpis.totalEnrolled}`,
      sub: `${snapshot.kpis.recentlyActiveCount} activos últimas 48h`,
      accent: COLORS.olive,
    },
  ];

  const cardGap = 4;
  const cardW = (contentWidth - cardGap * 2) / 3;
  const cardH = 22;

  kpiCards.forEach((card, idx) => {
    const col = idx % 3;
    const row = Math.floor(idx / 3);
    const cx = margin + col * (cardW + cardGap);
    const cy = y + row * (cardH + cardGap);

    doc.setFillColor(...COLORS.paper);
    doc.setDrawColor(...COLORS.border);
    doc.roundedRect(cx, cy, cardW, cardH, 2.5, 2.5, 'FD');

    // Barra superior de acento
    doc.setFillColor(...card.accent);
    doc.rect(cx + 2, cy, cardW - 4, 1.3, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(...COLORS.slate);
    doc.text(card.label, cx + 3.5, cy + 6);

    doc.setFontSize(14);
    doc.setTextColor(...card.accent);
    doc.text(card.value, cx + 3.5, cy + 13.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(...COLORS.slate);
    doc.text(card.sub, cx + 3.5, cy + 19);
  });

  y += cardH * 2 + cardGap + 8;

  // ============================================================================
  // GRÁFICO 1: DISTRIBUCIÓN POR MEDIO DE PAGO
  // ============================================================================
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(...COLORS.espresso);
  doc.text('2. Distribución por Medio de Pago y Recaudación', margin, y);
  y += 4;

  const box1H = 44;
  doc.setFillColor(...COLORS.white);
  doc.setDrawColor(...COLORS.border);
  doc.roundedRect(margin, y, contentWidth, box1H, 2.5, 2.5, 'FD');

  const methodColors: Record<string, [number, number, number]> = {
    payphone: COLORS.blue,
    bank_transfer: COLORS.terracotta,
    admin_grant: COLORS.olive,
  };

  let barY = y + 7;
  const labelColW = 54;
  const barMaxW = contentWidth - labelColW - 48;

  snapshot.methodBreakdown.forEach((m) => {
    const color = methodColors[m.method] || COLORS.slate;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(...COLORS.espresso);
    doc.text(m.label, margin + 4, barY + 3.5);

    // Track
    doc.setFillColor(240, 236, 229);
    doc.roundedRect(margin + labelColW, barY, barMaxW, 5.5, 1.5, 1.5, 'F');

    // Fill
    const fillW = Math.max(m.percentage > 0 ? 3 : 0, (barMaxW * m.percentage) / 100);
    if (fillW > 0) {
      doc.setFillColor(...color);
      doc.roundedRect(margin + labelColW, barY, fillW, 5.5, 1.5, 1.5, 'F');
    }

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...COLORS.slate);
    doc.text(
      `${m.count} (${m.percentage}%) · $${m.revenueUsd.toFixed(2)}`,
      margin + labelColW + barMaxW + 3,
      barY + 4
    );

    barY += 11.5;
  });

  y += box1H + 8;

  // ============================================================================
  // GRÁFICO 2: EVOLUCIÓN DE INSCRIPCIONES POR FECHA
  // ============================================================================
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(...COLORS.espresso);
  doc.text('3. Evolución de Inscripciones por Fecha', margin, y);
  y += 4;

  const chartH = 56;
  doc.setFillColor(...COLORS.white);
  doc.setDrawColor(...COLORS.border);
  doc.roundedRect(margin, y, contentWidth, chartH, 2.5, 2.5, 'FD');

  const recentDays = snapshot.dailyEnrollments.slice(-14);
  if (recentDays.length === 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(...COLORS.slate);
    doc.text('Aún no hay registros de inscripciones para graficar.', margin + 8, y + 28);
  } else {
    const plotX = margin + 12;
    const plotY = y + 8;
    const plotW = contentWidth - 18;
    const plotH = chartH - 22;
    const maxVal = Math.max(1, ...recentDays.map((d) => d.total));

    // Líneas de cuadrícula horizontales
    doc.setDrawColor(232, 226, 216);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(...COLORS.slate);
    for (let step = 0; step <= 3; step += 1) {
      const gy = plotY + plotH - (plotH * step) / 3;
      doc.line(plotX, gy, plotX + plotW, gy);
      const valLabel = Math.round((maxVal * step) / 3);
      doc.text(String(valLabel), margin + 4, gy + 1.5);
    }

    const slotW = plotW / recentDays.length;
    const barW = Math.min(10, slotW * 0.58);

    recentDays.forEach((d, i) => {
      const bx = plotX + i * slotW + (slotW - barW) / 2;
      const totalH = (d.total / maxVal) * plotH;
      const payphoneH = (d.payphone / maxVal) * plotH;
      const transferH = Math.max(0, totalH - payphoneH);

      // Transferencia (base)
      if (transferH > 0) {
        doc.setFillColor(...COLORS.terracotta);
        doc.rect(bx, plotY + plotH - transferH, barW, transferH, 'F');
      }
      // PayPhone (arriba)
      if (payphoneH > 0) {
        doc.setFillColor(...COLORS.blue);
        doc.rect(bx, plotY + plotH - transferH - payphoneH, barW, payphoneH, 'F');
      }

      // Valor encima
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.setTextColor(...COLORS.espresso);
      doc.text(String(d.total), bx + barW / 2, plotY + plotH - totalH - 1.5, { align: 'center' });

      // Etiqueta fecha
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.5);
      doc.setTextColor(...COLORS.slate);
      doc.text(d.label, bx + barW / 2, plotY + plotH + 4.5, { align: 'center' });
    });

    // Leyenda
    doc.setFillColor(...COLORS.blue);
    doc.rect(margin + 12, y + chartH - 6.5, 3, 3, 'F');
    doc.setFontSize(7.2);
    doc.setTextColor(...COLORS.slate);
    doc.text('PayPhone', margin + 17, y + chartH - 4);

    doc.setFillColor(...COLORS.terracotta);
    doc.rect(margin + 38, y + chartH - 6.5, 3, 3, 'F');
    doc.text('Transferencia Bancaria', margin + 43, y + chartH - 4);
  }

  // ============================================================================
  // PÁGINA 2: PARTICIPACIÓN POR CLASE + PROGRESO + TABLA COMPLETA DE ESTUDIANTES
  // ============================================================================
  doc.addPage();
  y = 18;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(...COLORS.espresso);
  doc.text('4. Rendimiento Académico por Clase (Clases 1 a 4)', margin, y);
  y += 4;

  // Gráfico de barras agrupadas por clase
  const classChartH = 48;
  doc.setFillColor(...COLORS.white);
  doc.setDrawColor(...COLORS.border);
  doc.roundedRect(margin, y, contentWidth, classChartH, 2.5, 2.5, 'FD');

  const maxClassStudents = Math.max(
    1,
    ...snapshot.kpis.classMetrics.map((c) => Math.max(c.studentCount, c.completedCount))
  );
  let cyRow = y + 7;
  const classLabelW = 68;
  const classBarMaxW = contentWidth - classLabelW - 44;

  snapshot.kpis.classMetrics.forEach((cm) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.setTextColor(...COLORS.espresso);
    const shortTitle = cm.title.length > 36 ? `${cm.title.slice(0, 35)}…` : cm.title;
    doc.text(shortTitle, margin + 4, cyRow + 3.2);

    // Barra ingresaron
    const wIn = Math.max(cm.studentCount > 0 ? 2.5 : 0, (classBarMaxW * cm.studentCount) / maxClassStudents);
    doc.setFillColor(238, 233, 224);
    doc.rect(margin + classLabelW, cyRow, classBarMaxW, 3.2, 'F');
    if (wIn > 0) {
      doc.setFillColor(...COLORS.blue);
      doc.rect(margin + classLabelW, cyRow, wIn, 3.2, 'F');
    }

    // Barra completaron
    const wComp = Math.max(cm.completedCount > 0 ? 2.5 : 0, (classBarMaxW * cm.completedCount) / maxClassStudents);
    doc.setFillColor(238, 233, 224);
    doc.rect(margin + classLabelW, cyRow + 3.8, classBarMaxW, 3.2, 'F');
    if (wComp > 0) {
      doc.setFillColor(...COLORS.emerald);
      doc.rect(margin + classLabelW, cyRow + 3.8, wComp, 3.2, 'F');
    }

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.3);
    doc.setTextColor(...COLORS.slate);
    doc.text(
      `${cm.studentCount} ing. / ${cm.completedCount} comp. (${cm.averageMinutes}m)`,
      margin + classLabelW + classBarMaxW + 3,
      cyRow + 4.8
    );

    cyRow += 10;
  });

  y += classChartH + 6;

  // Tabla resumen por clase
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    head: [['Clase', 'Ingresaron', 'Completaron', 'Prom. Estudio', 'Reproducciones']],
    body: snapshot.kpis.classMetrics.map((c) => [
      c.title,
      String(c.studentCount),
      String(c.completedCount),
      `${c.averageMinutes} min`,
      String(c.totalVideoPlays),
    ]),
    styles: {
      fontSize: 8,
      cellPadding: 2.5,
      textColor: COLORS.espresso,
      lineColor: COLORS.border,
      lineWidth: 0.2,
    },
    headStyles: {
      fillColor: COLORS.terracotta,
      textColor: COLORS.white,
      fontStyle: 'bold',
    },
    alternateRowStyles: {
      fillColor: COLORS.paper,
    },
  });

  const afterClassTableY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || y + 40;
  y = afterClassTableY + 10;

  // ============================================================================
  // TABLA COMPLETA DE ESTUDIANTES E INSCRIPCIONES
  // ============================================================================
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(...COLORS.espresso);
  doc.text(`5. Directorio Completo de Estudiantes e Inscripciones (${snapshot.students.length})`, margin, y);
  y += 3;

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin, top: 18, bottom: 16 },
    head: [
      [
        '#',
        'Estudiante',
        'Correo',
        'Teléfono',
        'Inscripción',
        'Medio',
        'Estado',
        'Monto',
        'Estudio',
        'Avance',
      ],
    ],
    body: snapshot.students.map((st, idx) => [
      String(idx + 1),
      st.fullName,
      st.email,
      st.phone || '—',
      formatDateShortEs(st.enrolledAt),
      st.paymentMethod === 'payphone'
        ? 'PayPhone'
        : st.paymentMethod === 'bank_transfer'
          ? 'Transferencia'
          : 'Acceso Directo',
      statusLabelEs(st.paymentStatus),
      st.amountUsd > 0 ? `$${st.amountUsd.toFixed(2)}` : '$0.00',
      formatStudyTime(st.totalActiveMinutes),
      `${st.overallProgressPercent}% (${st.completedClasses}/4)`,
    ]),
    styles: {
      fontSize: 7.2,
      cellPadding: 2.2,
      textColor: COLORS.espresso,
      lineColor: COLORS.border,
      lineWidth: 0.18,
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: COLORS.espresso,
      textColor: COLORS.white,
      fontStyle: 'bold',
      fontSize: 7.3,
    },
    alternateRowStyles: {
      fillColor: COLORS.paper,
    },
    columnStyles: {
      0: { cellWidth: 7, halign: 'center' },
      1: { cellWidth: 28 },
      2: { cellWidth: 34 },
      3: { cellWidth: 20 },
      4: { cellWidth: 18 },
      5: { cellWidth: 19 },
      6: { cellWidth: 17 },
      7: { cellWidth: 13, halign: 'right' },
      8: { cellWidth: 14, halign: 'right' },
      9: { cellWidth: 16, halign: 'center' },
    },
  });

  // Pie de página y numeración en todas las páginas
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setDrawColor(...COLORS.border);
    doc.line(margin, pageHeight - 12, pageWidth - margin, pageHeight - 12);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...COLORS.slate);
    doc.text('Wisdom Academy · Paz en la mesa · Reporte Estadístico Oficial', margin, pageHeight - 7);
    doc.text(`Página ${p} de ${totalPages}`, pageWidth - margin, pageHeight - 7, { align: 'right' });
  }

  const fileDate = new Date().toISOString().slice(0, 10);
  doc.save(`paz-en-la-mesa-estadisticas-${fileDate}.pdf`);
}
