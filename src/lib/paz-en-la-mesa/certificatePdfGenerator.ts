import jsPDF from 'jspdf';
import { PAZ_CERTIFICATE_SIGNATURES } from './certificateSignatures';

export interface PazCertificateInput {
  studentName: string;
  studentEmail?: string | null;
  referenceCode?: string | null;
  issuedAt?: string | null;
}

const PALETTE = {
  ivory: [250, 248, 245] as [number, number, number],
  paper: [244, 239, 230] as [number, number, number],
  espresso: [43, 41, 39] as [number, number, number],
  terracotta: [143, 78, 56] as [number, number, number],
  gold: [197, 160, 89] as [number, number, number],
  goldDark: [154, 118, 52] as [number, number, number],
  olive: [79, 98, 67] as [number, number, number],
  slate: [92, 87, 80] as [number, number, number],
  white: [255, 255, 255] as [number, number, number],
};

function formatIssuedDateEs(iso?: string | null): string {
  const date = iso ? new Date(iso) : new Date();
  const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;
  return new Intl.DateTimeFormat('es-EC', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'America/Guayaquil',
  }).format(safeDate);
}

function buildFolio(name: string, referenceCode?: string | null): string {
  if (referenceCode && referenceCode.trim()) {
    return `CERT-${referenceCode.trim().toUpperCase()}`;
  }
  const clean = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase()
    .slice(0, 6);
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return `CERT-PAZ-${clean || 'ALUMNO'}-${stamp}`;
}

/**
 * Genera el Certificado Oficial de Culminación del Taller «Paz en la mesa»
 * en formato A4 horizontal con estándares académicos y editoriales.
 */
export function buildPazCertificateDocument(input: PazCertificateInput): {
  doc: jsPDF;
  filename: string;
} {
  const studentName = (input.studentName || 'Participante Oficial').trim();
  const issuedDate = formatIssuedDateEs(input.issuedAt);
  const folio = buildFolio(studentName, input.referenceCode);

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
  });

  const W = doc.internal.pageSize.getWidth(); // 297mm
  const H = doc.internal.pageSize.getHeight(); // 210mm
  const cx = W / 2;

  // Fondo marfil cálido
  doc.setFillColor(...PALETTE.ivory);
  doc.rect(0, 0, W, H, 'F');

  // Marco exterior oscuro institucional
  doc.setDrawColor(...PALETTE.espresso);
  doc.setLineWidth(1.4);
  doc.rect(8, 8, W - 16, H - 16);

  // Segundo marco dorado fino
  doc.setDrawColor(...PALETTE.gold);
  doc.setLineWidth(0.6);
  doc.rect(11.5, 11.5, W - 23, H - 23);

  // Tercer filete sutil interior
  doc.setDrawColor(222, 210, 190);
  doc.setLineWidth(0.25);
  doc.rect(13.5, 13.5, W - 27, H - 27);

  // Esquineros ornamentales en terracota y dorado
  const cornerLen = 10;
  const corners: Array<[number, number, number, number]> = [
    [11.5, 11.5, 1, 1],
    [W - 11.5, 11.5, -1, 1],
    [11.5, H - 11.5, 1, -1],
    [W - 11.5, H - 11.5, -1, -1],
  ];
  doc.setDrawColor(...PALETTE.terracotta);
  doc.setLineWidth(1.1);
  for (const [x, y, dx, dy] of corners) {
    doc.line(x, y, x + dx * cornerLen, y);
    doc.line(x, y, x, y + dy * cornerLen);
  }

  // Emblema superior institucional
  doc.setFillColor(...PALETTE.espresso);
  doc.roundedRect(cx - 56, 17, 112, 8.5, 2, 2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(...PALETTE.gold);
  doc.text('WISDOM ACADEMY  ·  FORMACIÓN INTEGRAL', cx, 22.6, { align: 'center' });

  // Título principal del certificado
  doc.setFont('times', 'bold');
  doc.setFontSize(26);
  doc.setTextColor(...PALETTE.espresso);
  doc.text('CERTIFICADO DE CULMINACIÓN', cx, 39, { align: 'center' });

  // Subtítulo del taller
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(...PALETTE.terracotta);
  doc.text(
    'TALLER MAGISTRAL «PAZ EN LA MESA, ORDEN EN EL BOLSILLO Y FUEGO EN EL CORAZÓN»',
    cx,
    47,
    { align: 'center' }
  );

  // Línea divisoria dorada bajo el subtítulo
  doc.setDrawColor(...PALETTE.gold);
  doc.setLineWidth(0.5);
  doc.line(cx - 48, 51, cx + 48, 51);

  // Dedicatoria formal
  doc.setFont('times', 'italic');
  doc.setFontSize(12);
  doc.setTextColor(...PALETTE.slate);
  doc.text('Se otorga la presente distinción académica y formativa a:', cx, 60, { align: 'center' });

  // Nombre completo del participante
  doc.setFont('times', 'bold');
  const nameFontSize = studentName.length > 34 ? 22 : studentName.length > 26 ? 25 : 28;
  doc.setFontSize(nameFontSize);
  doc.setTextColor(...PALETTE.espresso);
  doc.text(studentName, cx, 74, { align: 'center' });

  // Línea ornamental bajo el nombre
  doc.setDrawColor(...PALETTE.terracotta);
  doc.setLineWidth(0.7);
  doc.line(cx - 72, 78, cx + 72, 78);

  // Redacción académica formal del cumplimiento de los 15 días de estudio
  const academicParagraph =
    'Por haber ingresado con sus credenciales oficiales a la plataforma de Wisdom Academy y completado ' +
    'satisfactoriamente el programa intensivo de quince (15) días de estudio y formación práctica, estructurado en ' +
    'cuatro (4) clases magistrales impartidas a razón de una por jornada (Mesa Limpia, Bolsillos con Propósito, ' +
    'Oídos Despiertos y Fuego en el Hogar), siete (7) días consecutivos del Reto Diario de Altar Familiar y ' +
    'cuatro (4) jornadas de participación en las transmisiones en vivo exclusivas para los estudiantes del taller.';

  doc.setFont('times', 'normal');
  doc.setFontSize(11.3);
  doc.setTextColor(...PALETTE.espresso);
  const wrappedLines = doc.splitTextToSize(academicParagraph, 226);
  doc.text(wrappedLines, cx, 88, { align: 'center', lineHeightFactor: 1.42 });

  // Bloque curricular de 3 columnas (4 clases + 7 días reto + 4 días en vivo = 15 días)
  const boxY = 122;
  const boxH = 24;
  const colW = 68;
  const gap = 8;
  const startX = cx - (colW * 3 + gap * 2) / 2;

  const pillars = [
    {
      num: '4 CLASES',
      title: 'Clases Magistrales',
      desc: '1 clase por día · 4 bloques prácticos',
      accent: PALETTE.terracotta,
    },
    {
      num: '7 DÍAS',
      title: 'Reto Diario Familiar',
      desc: 'Altar familiar y bitácora diaria',
      accent: PALETTE.goldDark,
    },
    {
      num: '4 DÍAS',
      title: 'Transmisiones en Vivo',
      desc: 'Sesiones exclusivas del taller',
      accent: PALETTE.olive,
    },
  ];

  pillars.forEach((p, idx) => {
    const px = startX + idx * (colW + gap);
    doc.setFillColor(...PALETTE.paper);
    doc.setDrawColor(219, 208, 190);
    doc.setLineWidth(0.35);
    doc.roundedRect(px, boxY, colW, boxH, 2.5, 2.5, 'FD');

    doc.setFillColor(...p.accent);
    doc.rect(px + 4, boxY, colW - 8, 1.3, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(...p.accent);
    doc.text(p.num, px + colW / 2, boxY + 8, { align: 'center' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(...PALETTE.espresso);
    doc.text(p.title, px + colW / 2, boxY + 14, { align: 'center' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.4);
    doc.setTextColor(...PALETTE.slate);
    doc.text(p.desc, px + colW / 2, boxY + 19.5, { align: 'center' });
  });

  // Etiqueta resumen de duración total
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(...PALETTE.terracotta);
  doc.text('DURACIÓN TOTAL ACREDITADA: 15 DÍAS DE ESTUDIO CONTINUO', cx, 154, { align: 'center' });

  // Sección de firmas y sello oficial
  const sigY = 178.5;
  const leftSigX = 64;
  const rightSigX = W - 64;

  // Firma 1: Samuel Palacio (imagen digitalizada centrada sobre su línea)
  const samuelSigW = 54;
  const samuelSigH = samuelSigW / PAZ_CERTIFICATE_SIGNATURES.samuel.aspectRatio;
  doc.addImage(
    PAZ_CERTIFICATE_SIGNATURES.samuel.dataUri,
    'PNG',
    leftSigX - samuelSigW / 2,
    sigY - 1.8 - samuelSigH,
    samuelSigW,
    samuelSigH,
    'sig-samuel',
    'FAST'
  );
  doc.setDrawColor(...PALETTE.espresso);
  doc.setLineWidth(0.45);
  doc.line(leftSigX - 36, sigY, leftSigX + 36, sigY);
  doc.setFont('times', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(...PALETTE.espresso);
  doc.text('Samuel Palacio', leftSigX, sigY + 4.8, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(...PALETTE.slate);
  doc.text('Director y Expositor · Wisdom Academy', leftSigX, sigY + 9, { align: 'center' });

  // Sello central dorado
  doc.setFillColor(...PALETTE.espresso);
  doc.circle(cx, sigY - 3.5, 12, 'F');
  doc.setDrawColor(...PALETTE.gold);
  doc.setLineWidth(0.8);
  doc.circle(cx, sigY - 3.5, 10, 'S');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.4);
  doc.setTextColor(...PALETTE.gold);
  doc.text('WISDOM', cx, sigY - 5.7, { align: 'center' });
  doc.text('ACADEMY', cx, sigY - 2.3, { align: 'center' });
  doc.setFontSize(5.5);
  doc.text('15 DÍAS', cx, sigY + 1.5, { align: 'center' });

  // Firma 2: Gabby Palacio (imagen digitalizada centrada sobre su línea)
  const gabbySigH = 16.5;
  const gabbySigW = gabbySigH * PAZ_CERTIFICATE_SIGNATURES.gabby.aspectRatio;
  doc.addImage(
    PAZ_CERTIFICATE_SIGNATURES.gabby.dataUri,
    'PNG',
    rightSigX - gabbySigW / 2,
    sigY - 1.2 - gabbySigH,
    gabbySigW,
    gabbySigH,
    'sig-gabby',
    'FAST'
  );
  doc.setDrawColor(...PALETTE.espresso);
  doc.setLineWidth(0.45);
  doc.line(rightSigX - 36, sigY, rightSigX + 36, sigY);
  doc.setFont('times', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(...PALETTE.espresso);
  doc.text('Gabby Palacio', rightSigX, sigY + 4.8, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(...PALETTE.slate);
  doc.text('Directora y Expositora · Wisdom Academy', rightSigX, sigY + 9, { align: 'center' });

  // Pie de verificación oficial
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(...PALETTE.slate);
  const emailPart = input.studentEmail ? `   |   Credencial: ${input.studentEmail}` : '';
  doc.text(
    `Emitido el ${issuedDate}   |   Folio: ${folio}${emailPart}`,
    cx,
    H - 16.5,
    { align: 'center' }
  );

  const safeFile = studentName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase();

  return {
    doc,
    filename: `certificado-paz-en-la-mesa-${safeFile || 'participante'}.pdf`,
  };
}

export function generatePazCompletionCertificatePdf(input: PazCertificateInput): void {
  const { doc, filename } = buildPazCertificateDocument(input);
  doc.save(filename);
}

export function previewPazCompletionCertificatePdf(input: PazCertificateInput): void {
  const { doc } = buildPazCertificateDocument(input);
  const blobUrl = doc.output('bloburl');
  if (typeof window !== 'undefined') {
    window.open(String(blobUrl), '_blank', 'noopener,noreferrer');
  }
}
