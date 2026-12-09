'use client';

import React from 'react';
import Link from 'next/link';
import { WisdomIcon } from '@/components/ui/WisdomIcon';
import { PAZ_PRICING } from '@/lib/paz-en-la-mesa/content';
import { formatPazUsd } from '@/lib/paz-en-la-mesa/config';

export interface PazPresaleEndedNoticeProps {
  compact?: boolean;
  showCta?: boolean;
  ctaHref?: string;
  onEnrollClick?: () => void;
  presaleLinkBlocked?: boolean;
}

/**
 * Aviso oficial de cierre de preventa, agradecimiento a los inscritos
 * e invitación a inscribirse con el precio regular vigente (USD 37 por hogar).
 */
export function PazPresaleEndedNotice({
  compact = false,
  showCta = true,
  ctaHref = '/paz-en-la-mesa/inscripcion?plan=official',
  onEnrollClick,
  presaleLinkBlocked = false,
}: PazPresaleEndedNoticeProps) {
  const regularPrice = formatPazUsd(PAZ_PRICING.officialCents);
  const presalePrice = formatPazUsd(PAZ_PRICING.presaleCents);

  return (
    <div
      role="status"
      aria-label="Aviso de preventa finalizada y precio regular activo"
      data-testid="paz-presale-ended-notice"
      style={{
        background: 'linear-gradient(135deg, #fbf8f2 0%, #f3ece0 100%)',
        border: '1px solid rgba(197, 160, 89, 0.55)',
        borderLeft: '4px solid #8f4e38',
        borderRadius: compact ? '16px' : '20px',
        padding: compact ? '0.95rem 1.15rem' : '1.25rem 1.5rem',
        color: '#2b2927',
        boxShadow: '0 10px 28px rgba(43, 41, 39, 0.06)',
        marginBottom: compact ? '1rem' : '1.5rem',
      }}
    >
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.75rem',
          marginBottom: '0.45rem',
        }}
      >
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '0.4rem',
            padding: '0.24rem 0.7rem',
            borderRadius: '999px',
            background: 'rgba(92, 88, 71, 0.12)',
            color: '#5c5847',
            fontSize: '0.74rem',
            fontWeight: 800,
            textTransform: 'uppercase',
            letterSpacing: '0.06em',
          }}
        >
          <WisdomIcon name="check" size={13} /> Preventa finalizada · 8 de diciembre
        </span>

        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '0.45rem',
            fontSize: '0.82rem',
            fontWeight: 700,
            color: '#8f4e38',
          }}
        >
          <span style={{ textDecoration: 'line-through', color: '#8a8379', fontWeight: 600 }}>
            {presalePrice}
          </span>
          <span>Precio regular vigente: {regularPrice} / hogar</span>
        </span>
      </div>

      <p
        style={{
          margin: '0 0 0.4rem',
          fontFamily: 'var(--paz-serif, serif)',
          fontSize: compact ? '1.02rem' : '1.16rem',
          fontWeight: 700,
          color: '#2b2927',
          lineHeight: 1.35,
        }}
      >
        ¡Gracias de corazón a todos los hogares que se inscribieron en la preventa!
      </p>

      <p
        style={{
          margin: 0,
          fontSize: compact ? '0.86rem' : '0.92rem',
          color: '#5c5847',
          lineHeight: 1.55,
        }}
      >
        {presaleLinkBlocked
          ? 'El enlace de preventa ya fue desactivado porque esa etapa terminó el 8 de diciembre a la medianoche. '
          : 'La etapa de preventa cerró el 8 de diciembre a la medianoche. '}
        Aún estás a tiempo de sumarte: las <strong>4 clases magistrales y el Cuaderno de 24 páginas ya están liberados</strong>,
        más la sesión en vivo del 22 de diciembre y el Reto de 7 días. Inscríbete hoy con el{' '}
        <strong>precio regular de {regularPrice} por hogar</strong> hasta el 20 de diciembre.
      </p>

      {showCta && (
        <div style={{ marginTop: '0.85rem', display: 'flex', flexWrap: 'wrap', gap: '0.6rem' }}>
          {onEnrollClick ? (
            <button
              type="button"
              onClick={onEnrollClick}
              className="paz-btn paz-btn--primary paz-btn--small"
            >
              <WisdomIcon name="credit-card" size={15} />
              Inscribirme al precio regular ({regularPrice})
            </button>
          ) : (
            <Link href={ctaHref} className="paz-btn paz-btn--primary paz-btn--small">
              <WisdomIcon name="credit-card" size={15} />
              Inscribirme al precio regular ({regularPrice})
            </Link>
          )}
        </div>
      )}
    </div>
  );
}

export default PazPresaleEndedNotice;
