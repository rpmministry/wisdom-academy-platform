import { appUrl, emailConfig } from '../config';

/**
 * Envío de correo transaccional mediante Resend (API HTTP, sin SDK).
 * Los enlaces contienen tokens de un solo uso; nunca se registran en logs.
 */

export type MailResult = {
  sent: boolean;
  skipped?: 'not_configured' | 'provider_error';
  detail?: string;
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function layout(title: string, intro: string, body: string, cta?: { label: string; url: string }) {
  const base = appUrl().replace(/\/$/, '');
  const logoUrl = `${base}/brand/png/wisdom-logo-horizontal-on-dark.png`;
  return `<!doctype html>
<html lang="es">
  <body style="margin:0;background:#f5f6f8;color:#182238;font-family:Arial,Helvetica,sans-serif">
    <div style="max-width:620px;margin:0 auto;padding:28px 18px">
      <div style="background:#0b1b33;color:#ffffff;padding:18px 22px;border-radius:14px 14px 0 0">
        <img src="${escapeHtml(logoUrl)}" alt="Wisdom Academy" height="34" style="display:block;height:34px;width:auto;border:0" />
      </div>
      <div style="background:#ffffff;padding:24px 22px;border:1px solid #e2e6ee;border-top:0;border-radius:0 0 14px 14px">
        <h1 style="font-size:22px;margin:0 0 10px;color:#0b1b33">${escapeHtml(title)}</h1>
        <p style="font-size:15px;line-height:1.6;color:#3b465c;margin:0 0 16px">${escapeHtml(intro)}</p>
        ${body}
        ${
          cta
            ? `<p style="margin:22px 0 18px"><a href="${escapeHtml(cta.url)}" style="display:inline-block;background:#d9a441;color:#182238;text-decoration:none;font-weight:bold;padding:12px 18px;border-radius:9px">${escapeHtml(cta.label)}</a></p>
               <p style="font-size:12px;color:#6b7486;line-height:1.5">Si el botón no funciona, copia este enlace en tu navegador:<br>${escapeHtml(cta.url)}</p>`
            : ''
        }
      </div>
      <p style="font-size:11px;color:#8a93a5;text-align:center;line-height:1.6;margin:16px 0 0">
        Wisdom Academy · Este mensaje fue enviado por una compra o solicitud de cuenta.<br>
        Si no reconoces esta operación, ignora el mensaje o escríbenos desde ${escapeHtml(base)}.
      </p>
    </div>
  </body>
</html>`;
}

async function sendEmail(input: {
  to: string;
  subject: string;
  html: string;
  text: string;
}): Promise<MailResult> {
  const config = emailConfig();
  if (!config.configured) {
    return { sent: false, skipped: 'not_configured' };
  }
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: config.from,
        to: [input.to],
        reply_to: config.replyTo || undefined,
        subject: input.subject,
        html: input.html,
        text: input.text,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      let detail = `HTTP ${response.status}`;
      try {
        const errBody = (await response.json()) as { message?: string; name?: string };
        if (errBody?.message) detail = `${response.status}: ${errBody.message}`;
      } catch {
        // ignorar error de parseo
      }
      console.error('[email] Resend respondió con estado', response.status, detail);
      return { sent: false, skipped: 'provider_error', detail };
    }
    return { sent: true };
  } catch (error) {
    console.error(
      '[email] Error de red al enviar correo:',
      error instanceof Error ? error.name : 'unknown'
    );
    return { sent: false, skipped: 'provider_error' };
  }
}

export async function sendRegistrationResumeEmail(input: {
  to: string;
  name: string;
  products: string[];
  url: string;
}): Promise<MailResult> {
  const items = input.products.map((name) => escapeHtml(name)).join(' · ');
  const html = layout(
    'Tu compra está confirmada',
    `Hola ${input.name || 'estudiante'}, tu pago fue confirmado. Solo falta completar tus datos para activar tu espacio de estudio.`,
    `<div style="background:#f4f7fb;border:1px solid #e2e6ee;border-radius:10px;padding:12px 14px;font-size:14px;line-height:1.6;color:#2a3448">
       <strong>Producto:</strong> ${items}
     </div>
     <p style="font-size:13px;color:#6b7486;line-height:1.5;margin-top:14px">Este enlace es personal y caduca en 30 días. No lo compartas.</p>`,
    { label: 'Completar mi registro', url: input.url }
  );
  return sendEmail({
    to: input.to,
    subject: 'Completa tu registro en Wisdom Academy',
    html,
    text: `Hola ${input.name || 'estudiante'}. Tu pago fue confirmado. Completa tu registro: ${input.url}`,
  });
}

export async function sendWelcomeEmail(input: {
  to: string;
  name: string;
  products: string[];
  loginUrl: string;
  courseUrl?: string | null;
  verifyUrl?: string | null;
}): Promise<MailResult> {
  const items = input.products.map((name) => escapeHtml(name)).join(' · ');
  const html = layout(
    'Bienvenido a Wisdom Academy',
    `Hola ${input.name}, tu cuenta y tu matrícula están listas.`,
    `<div style="background:#f4f7fb;border:1px solid #e2e6ee;border-radius:10px;padding:12px 14px;font-size:14px;line-height:1.6;color:#2a3448">
       <strong>Producto:</strong> ${items}
     </div>
     <p style="font-size:14px;line-height:1.6;color:#3b465c;margin-top:14px">Ingresa con el correo de esta compra y la contraseña que acabas de crear.</p>
     ${
       input.verifyUrl
         ? `<p style="font-size:13px;line-height:1.5;color:#6b7486">Para verificar tu correo abre este enlace: <a href="${escapeHtml(input.verifyUrl)}">${escapeHtml(input.verifyUrl)}</a></p>`
         : ''
     }`,
    {
      label: 'Entrar a mi curso',
      url: input.courseUrl || input.loginUrl,
    }
  );
  return sendEmail({
    to: input.to,
    subject: 'Bienvenido a Wisdom Academy',
    html,
    text: `Hola ${input.name}. Tu cuenta está lista. Ingresa: ${input.loginUrl}`,
  });
}

export async function sendPasswordResetEmail(input: {
  to: string;
  name: string;
  url: string;
}): Promise<MailResult> {
  const html = layout(
    'Recupera tu acceso',
    `Hola ${input.name || 'estudiante'}, recibimos una solicitud para restablecer tu contraseña. El enlace caduca en 60 minutos y solo puede usarse una vez.`,
    `<p style="font-size:13px;color:#6b7486;line-height:1.5">Si no solicitaste este cambio, ignora este mensaje. Tu contraseña actual sigue siendo válida.</p>`,
    { label: 'Crear nueva contraseña', url: input.url }
  );
  return sendEmail({
    to: input.to,
    subject: 'Recupera tu acceso a Wisdom Academy',
    html,
    text: `Restablece tu contraseña: ${input.url}`,
  });
}

export async function sendEmailVerificationEmail(input: {
  to: string;
  name: string;
  url: string;
}): Promise<MailResult> {
  const html = layout(
    'Verifica tu correo',
    `Hola ${input.name || 'estudiante'}, confirma que este correo te pertenece para completar la seguridad de tu cuenta.`,
    `<p style="font-size:13px;color:#6b7486;line-height:1.5">El enlace caduca en 48 horas y solo puede usarse una vez.</p>`,
    { label: 'Verificar mi correo', url: input.url }
  );
  return sendEmail({
    to: input.to,
    subject: 'Verifica tu correo de Wisdom Academy',
    html,
    text: `Verifica tu correo: ${input.url}`,
  });
}

export async function sendPazWelcomeEmail(input: {
  to: string;
  name: string;
  reference: string;
  amountUsd: string;
  directEntryUrl: string;
  temporaryPassword?: string | null;
  loginUrl: string;
}): Promise<MailResult> {
  const safeName = escapeHtml(input.name || 'estudiante');
  const safeEmail = escapeHtml(input.to);
  const safeRef = escapeHtml(input.reference);
  const safeAmount = escapeHtml(input.amountUsd);
  const safeDirectUrl = escapeHtml(input.directEntryUrl);
  const safeLoginUrl = escapeHtml(input.loginUrl);
  let origin = 'https://wisdomacademy.alsiztech.com';
  try {
    origin = new URL(input.loginUrl).origin;
  } catch {
    origin = appUrl().replace(/\/$/, '') || 'https://wisdomacademy.alsiztech.com';
  }
  const headerLogoUrl = escapeHtml(`${origin}/brand/png/wisdom-logo-horizontal-on-dark.png`);
  const faviconUrl = escapeHtml(`${origin}/icon-192.png`);

  const passwordBlock = input.temporaryPassword
    ? `<span style="display:inline-block;background:#ffffff;border:1px solid #d9cebe;border-radius:8px;padding:6px 12px;font-family:Consolas,Monaco,monospace;font-size:15px;font-weight:700;color:#8f4e38;letter-spacing:0.04em">${escapeHtml(input.temporaryPassword)}</span>`
    : `<span style="color:#2b2927;font-size:14px;line-height:1.5">La contraseña que creaste en la página de confirmación del taller <em>(o tu contraseña habitual de Wisdom Academy si ya tenías cuenta)</em>.</span>`;

  const html = `<!doctype html>
<html lang="es">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <title>Acceso confirmado · Paz en la mesa</title>
  </head>
  <body style="margin:0;padding:0;background-color:#f2ede4;color:#2b2927;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0">
      Tu inscripción al taller Paz en la mesa está confirmada. Entra directamente con 1 clic.
    </div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f2ede4;padding:32px 16px">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background-color:#ffffff;border-radius:20px;overflow:hidden;border:1px solid #e4dacb;box-shadow:0 12px 32px rgba(43,41,39,0.08)">
            <!-- Cabecera editorial -->
            <tr>
              <td style="background:linear-gradient(135deg,#2b2927 0%,#3d3832 100%);padding:26px 32px;border-bottom:3px solid #c5a059">
                <img src="${headerLogoUrl}" alt="Wisdom Academy" height="38" style="display:block;height:38px;width:auto;border:0;margin:0 0 16px" />
                <p style="margin:0 0 6px;font-size:11px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:#e7c888">
                  La Mesa Real · Taller Oficial
                </p>
                <h1 style="margin:0;font-family:Georgia,'Times New Roman',serif;font-size:23px;line-height:1.25;font-weight:700;color:#faf8f5">
                  Paz en la mesa, orden en el bolsillo y fuego en el corazón
                </h1>
              </td>
            </tr>

            <!-- Cuerpo principal -->
            <tr>
              <td style="padding:32px">
                <div style="display:inline-block;background:#eef5f0;border:1px solid #c7dfd0;color:#1b4332;font-size:12px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;padding:6px 12px;border-radius:999px;margin-bottom:16px">
                  ✓ Inscripción Confirmada
                </div>

                <h2 style="margin:0 0 12px;font-family:Georgia,'Times New Roman',serif;font-size:22px;color:#2b2927;font-weight:700">
                  ¡Bienvenido, ${safeName}!
                </h2>
                <p style="margin:0 0 22px;font-size:15px;line-height:1.65;color:#55514b">
                  Tu pago (<strong>${safeAmount}</strong>) ha sido aprobado. Tu hogar ya tiene acceso completo al aula virtual del taller con Samuel y Gabby Palacio.
                </p>

                <!-- Tarjeta de credenciales -->
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#faf8f5;border:1px solid #e4dacb;border-radius:14px;margin-bottom:26px">
                  <tr>
                    <td style="padding:20px 22px">
                      <p style="margin:0 0 12px;font-size:11px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;color:#8f4e38">
                        Tus datos de acceso
                      </p>
                      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;line-height:1.6">
                        <tr>
                          <td style="padding:5px 0;color:#66615b;width:155px;vertical-align:top">Código de inscripción:</td>
                          <td style="padding:5px 0;color:#2b2927;font-weight:700;font-family:Consolas,Monaco,monospace">${safeRef}</td>
                        </tr>
                        <tr>
                          <td style="padding:5px 0;color:#66615b;vertical-align:top">Usuario (correo):</td>
                          <td style="padding:5px 0;color:#2b2927;font-weight:700">${safeEmail}</td>
                        </tr>
                        <tr>
                          <td style="padding:8px 0 0;color:#66615b;vertical-align:top">Contraseña:</td>
                          <td style="padding:8px 0 0">${passwordBlock}</td>
                        </tr>
                      </table>
                    </td>
                  </tr>
                </table>

                <!-- Botón CTA principal -->
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:26px">
                  <tr>
                    <td align="center">
                      <a href="${safeDirectUrl}" style="display:inline-block;background:linear-gradient(135deg,#b36a50 0%,#8f4e38 100%);color:#ffffff;text-decoration:none;font-weight:700;font-size:16px;padding:15px 30px;border-radius:12px;box-shadow:0 6px 18px rgba(143,78,56,0.28)">
                        Entrar directamente al taller →
                      </a>
                    </td>
                  </tr>
                  <tr>
                    <td align="center" style="padding-top:10px">
                      <span style="font-size:12px;color:#7a7256">Acceso automático en 1 clic sin volver a escribir tu contraseña</span>
                    </td>
                  </tr>
                </table>

                <!-- Qué incluye -->
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #e4dacb;padding-top:20px;margin-bottom:18px">
                  <tr>
                    <td>
                      <p style="margin:0 0 10px;font-size:13px;font-weight:700;color:#2b2927">
                        Lo que ya tienes disponible en tu aula:
                      </p>
                      <ul style="margin:0;padding-left:18px;font-size:13.5px;line-height:1.7;color:#55514b">
                        <li>Las 4 clases magistrales completas</li>
                        <li>Cuaderno de Trabajo PDF de 24 páginas</li>
                        <li>Reto de 7 días de Altar Familiar con checklist interactivo</li>
                        <li><strong>Sesión exclusiva en vivo:</strong> martes 22 de diciembre · 20:00 (Ecuador)</li>
                      </ul>
                    </td>
                  </tr>
                </table>

                <p style="margin:18px 0 0;font-size:12.5px;line-height:1.6;color:#7a7256">
                  También puedes ingresar cuando quieras desde <a href="${safeLoginUrl}" style="color:#8f4e38;text-decoration:underline">${safeLoginUrl}</a> con tu correo y contraseña.<br />
                  Si el botón principal no abre, copia este enlace directo en tu navegador:<br />
                  <span style="word-break:break-all;color:#66615b">${safeDirectUrl}</span>
                </p>
              </td>
            </tr>

            <!-- Pie de página -->
            <tr>
              <td style="background-color:#faf8f5;padding:20px 32px;border-top:1px solid #e4dacb;text-align:center">
                <img src="${faviconUrl}" alt="Wisdom Academy" width="26" height="26" style="display:inline-block;width:26px;height:26px;border-radius:6px;border:0;margin:0 0 8px" />
                <p style="margin:0;font-size:12px;line-height:1.6;color:#7a7256">
                  <strong>Wisdom Academy</strong> · Samuel y Gabby Palacio · Fundación Casa Main<br />
                  ¿Necesitas ayuda? Responde directamente a este correo o escríbenos por WhatsApp al +593 99 875 5759.
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  const textPassword = input.temporaryPassword
    ? `Contraseña temporal: ${input.temporaryPassword}`
    : 'Contraseña: la contraseña que creaste en la página de confirmación del taller (o tu contraseña habitual si ya tenías cuenta)';

  return sendEmail({
    to: input.to,
    subject: 'Acceso confirmado · Taller Paz en la mesa | Wisdom Academy',
    html,
    text: `Hola ${input.name || 'estudiante'}. Tu pago (${input.amountUsd}) fue confirmado.\nCódigo: ${input.reference}\nUsuario: ${input.to}\n${textPassword}\nEntra directamente aquí: ${input.directEntryUrl}`,
  });
}
