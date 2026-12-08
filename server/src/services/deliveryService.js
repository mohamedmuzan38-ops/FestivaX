import nodemailer from 'nodemailer';
import QRCode from 'qrcode';
import { config } from '../config.js';
import { generateTicketPdfBuffer } from '../utils/pdf.js';

let cachedTransporter = null;
let cachedTransportKey = '';

function isTestMode() {
  return process.env.NODE_ENV === 'test';
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function resolvePublicOrigin(req = null) {
  const configured = String(process.env.PUBLIC_APP_URL || '').trim().replace(/\/+$/, '');
  const reqOrigin = req?.get?.('origin');
  const cleanReqOrigin = reqOrigin && reqOrigin !== 'null' ? reqOrigin.replace(/\/+$/, '') : '';
  const isConfiguredLocal = !configured || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(configured);
  if (configured && !isConfiguredLocal) {
    return configured;
  }
  if (cleanReqOrigin) {
    return cleanReqOrigin;
  }
  return configured || (config.publicAppUrl || 'http://localhost:5173').replace(/\/+$/, '');
}

export function normalizeE164Phone(raw) {
  const str = String(raw || '').trim();
  if (!str) return '';
  const digits = str.replace(/\D/g, '');
  if (!digits) return '';
  if (str.startsWith('+')) return `+${digits}`;
  if (digits.startsWith('00')) return `+${digits.slice(2)}`;
  if (/^6\d{8}$/.test(digits)) return `+224${digits}`;
  return `+${digits}`;
}

export function isSmtpConfigured() {
  if (!config.smtpHost) return false;
  const isLocalHost = config.smtpHost === 'localhost' || config.smtpHost === '127.0.0.1';
  if (isLocalHost) return true;
  return Boolean(config.smtpUser && config.smtpPass);
}

export function getDeliveryStatusSummary() {
  return {
    publicAppUrl: config.publicAppUrl,
    emailProvider: config.resendApiKey ? 'resend' : isSmtpConfigured() ? 'smtp' : 'none',
    smsProvider:
      config.twilioAccountSid && config.twilioAuthToken && config.twilioSmsFrom
        ? 'twilio_sms'
        : config.smsWebhookUrl
          ? 'webhook_sms'
          : 'none',
    whatsappProvider:
      config.whatsappToken && config.whatsappPhoneNumberId
        ? 'whatsapp_cloud'
        : config.twilioAccountSid && config.twilioAuthToken && config.twilioWhatsappFrom
          ? 'twilio_whatsapp'
          : config.smsWebhookUrl
            ? 'webhook_whatsapp'
            : 'none',
  };
}

export async function verifySmtpConnection() {
  const transporter = getSmtpTransporter();
  if (!transporter) {
    return { ok: false, reason: 'SMTP non configuré (renseignez SMTP_HOST, SMTP_USER et SMTP_PASS dans server/.env).' };
  }
  try {
    await transporter.verify();
    return { ok: true, host: config.smtpHost, port: config.smtpPort, user: config.smtpUser };
  } catch (err) {
    return { ok: false, reason: err.message };
  }
}

function getSmtpTransporter() {
  if (!isSmtpConfigured()) return null;
  const key = `${config.smtpHost}:${config.smtpPort}:${config.smtpSecure}:${config.smtpUser}`;
  if (cachedTransporter && cachedTransportKey === key) {
    return cachedTransporter;
  }
  cachedTransporter = nodemailer.createTransport({
    host: config.smtpHost,
    port: config.smtpPort,
    secure: config.smtpSecure,
    ...(config.smtpUser || config.smtpPass
      ? {
          auth: {
            user: config.smtpUser,
            pass: config.smtpPass,
          },
        }
      : {}),
  });
  cachedTransportKey = key;
  return cachedTransporter;
}

export async function sendRealEmail({ to, subject, text, html, attachments = [] }) {
  const target = String(to || '').trim();
  if (!target || !target.includes('@')) {
    return { delivered: false, simulated: true, provider: 'none', reason: 'Destinataire e-mail manquant' };
  }
  if (isTestMode()) {
    return { delivered: false, simulated: true, provider: 'test' };
  }

  if (config.resendApiKey) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: config.mailFrom,
          to: [target],
          subject,
          text,
          html: html || undefined,
          attachments: attachments
            .filter((att) => !att.cid && att.content)
            .map((att) => ({
              filename: att.filename,
              content: Buffer.isBuffer(att.content)
                ? att.content.toString('base64')
                : Buffer.from(att.content).toString('base64'),
            })),
        }),
      });
      if (!res.ok) {
        const body = await res.text();
        throw new Error(`Resend HTTP ${res.status}: ${body}`);
      }
      return { delivered: true, simulated: false, provider: 'resend' };
    } catch (err) {
      console.error('[Guinévent Email Resend]', err.message);
      return { delivered: false, simulated: false, provider: 'resend', error: err.message };
    }
  }

  const transporter = getSmtpTransporter();
  if (!transporter) {
    return { delivered: false, simulated: true, provider: 'none', reason: 'SMTP non configuré' };
  }

  try {
    await transporter.sendMail({
      from: config.mailFrom,
      to: target,
      subject,
      text,
      html: html || undefined,
      attachments,
    });
    return { delivered: true, simulated: false, provider: 'smtp' };
  } catch (err) {
    console.error('[Guinévent Email SMTP]', err.message);
    return { delivered: false, simulated: false, provider: 'smtp', error: err.message };
  }
}

async function sendTwilioMessage({ to, from, body }) {
  const auth = Buffer.from(`${config.twilioAccountSid}:${config.twilioAuthToken}`).toString('base64');
  const params = new URLSearchParams({ To: to, From: from, Body: body });
  const res = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(config.twilioAccountSid)}/Messages.json`,
    {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
    }
  );
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Twilio HTTP ${res.status}: ${errText}`);
  }
}

async function sendWebhookMessage({ to, channel, message }) {
  const res = await fetch(config.smsWebhookUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(config.smsWebhookToken ? { Authorization: `Bearer ${config.smsWebhookToken}` } : {}),
    },
    body: JSON.stringify({ to, channel, message }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Webhook ${channel} HTTP ${res.status}: ${errText}`);
  }
}

export async function sendRealSms({ to, message }) {
  const phone = normalizeE164Phone(to);
  if (!phone) {
    return { delivered: false, simulated: true, provider: 'none', reason: 'Numéro manquant' };
  }
  if (isTestMode()) {
    return { delivered: false, simulated: true, provider: 'test' };
  }

  if (config.twilioAccountSid && config.twilioAuthToken && config.twilioSmsFrom) {
    try {
      await sendTwilioMessage({ to: phone, from: config.twilioSmsFrom, body: message });
      return { delivered: true, simulated: false, provider: 'twilio_sms' };
    } catch (err) {
      console.error('[Guinévent SMS Twilio]', err.message);
      return { delivered: false, simulated: false, provider: 'twilio_sms', error: err.message };
    }
  }

  if (config.smsWebhookUrl) {
    try {
      await sendWebhookMessage({ to: phone, channel: 'sms', message });
      return { delivered: true, simulated: false, provider: 'webhook_sms' };
    } catch (err) {
      console.error('[Guinévent SMS Webhook]', err.message);
      return { delivered: false, simulated: false, provider: 'webhook_sms', error: err.message };
    }
  }

  return { delivered: false, simulated: true, provider: 'none', reason: 'Passerelle SMS non configurée' };
}

export async function sendRealWhatsapp({ to, message }) {
  const phone = normalizeE164Phone(to);
  if (!phone) {
    return { delivered: false, simulated: true, provider: 'none', reason: 'Numéro manquant' };
  }
  if (isTestMode()) {
    return { delivered: false, simulated: true, provider: 'test' };
  }

  if (config.whatsappToken && config.whatsappPhoneNumberId) {
    try {
      const res = await fetch(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(config.whatsappPhoneNumberId)}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${config.whatsappToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            to: phone.replace(/^\+/, ''),
            type: 'text',
            text: { body: message },
          }),
        }
      );
      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`WhatsApp Cloud HTTP ${res.status}: ${errText}`);
      }
      return { delivered: true, simulated: false, provider: 'whatsapp_cloud' };
    } catch (err) {
      console.error('[Guinévent WhatsApp Cloud]', err.message);
      return { delivered: false, simulated: false, provider: 'whatsapp_cloud', error: err.message };
    }
  }

  if (config.twilioAccountSid && config.twilioAuthToken && config.twilioWhatsappFrom) {
    try {
      const from = config.twilioWhatsappFrom.startsWith('whatsapp:')
        ? config.twilioWhatsappFrom
        : `whatsapp:${config.twilioWhatsappFrom}`;
      await sendTwilioMessage({ to: `whatsapp:${phone}`, from, body: message });
      return { delivered: true, simulated: false, provider: 'twilio_whatsapp' };
    } catch (err) {
      console.error('[Guinévent WhatsApp Twilio]', err.message);
      return { delivered: false, simulated: false, provider: 'twilio_whatsapp', error: err.message };
    }
  }

  if (config.smsWebhookUrl) {
    try {
      await sendWebhookMessage({ to: phone, channel: 'whatsapp', message });
      return { delivered: true, simulated: false, provider: 'webhook_whatsapp' };
    } catch (err) {
      console.error('[Guinévent WhatsApp Webhook]', err.message);
      return { delivered: false, simulated: false, provider: 'webhook_whatsapp', error: err.message };
    }
  }

  return { delivered: false, simulated: true, provider: 'none', reason: 'API WhatsApp non configurée' };
}

function buildTicketEmailContent({ ticket, ticketLink, eventTitle, eventDateStr, locationLine, qrCid }) {
  const safeName = escapeHtml(ticket.attendee_name || 'Participant');
  const safeEvent = escapeHtml(eventTitle);
  const safeTier = escapeHtml(ticket.ticket_type_name || 'Standard');
  const safeLocation = escapeHtml(locationLine || '-');
  const safeNumber = escapeHtml(ticket.ticket_number);
  const safeLink = escapeHtml(ticketLink);

  const text = [
    `Bonjour ${ticket.attendee_name || 'Participant'},`,
    '',
    `Votre billet électronique pour "${eventTitle}" est prêt !`,
    `- Titulaire : ${ticket.attendee_name}`,
    `- Catégorie : ${ticket.ticket_type_name || 'Standard'}`,
    `- Date : ${eventDateStr}`,
    `- Lieu : ${locationLine || '-'}`,
    `- N° Billet : ${ticket.ticket_number}`,
    '',
    ticketLink ? `Ouvrir votre billet QR sur téléphone : ${ticketLink}` : '',
    'Votre billet PDF et votre QR code PNG sont également joints à cet e-mail.',
    '',
    'Présentez ce QR code à l’entrée le jour de l’événement.',
  ]
    .filter(Boolean)
    .join('\n');

  const html = `
    <div style="font-family: 'Segoe UI', Arial, sans-serif; background:#F2F7FC; padding:24px; color:#1E293B;">
      <div style="max-width:560px; margin:0 auto; background:#FFFFFF; border:1px solid #DCE6F2; border-radius:16px; overflow:hidden;">
        <div style="background:#123B5D; color:#FFFFFF; padding:20px 24px;">
          <div style="font-size:12px; letter-spacing:0.08em; text-transform:uppercase; opacity:0.85;">Guinévent · Billet QR Officiel</div>
          <h1 style="margin:6px 0 0; font-size:20px; color:#FFFFFF;">${safeEvent}</h1>
        </div>
        <div style="padding:22px 24px;">
          <p style="margin:0 0 14px;">Bonjour <strong>${safeName}</strong>,</p>
          <p style="margin:0 0 16px; color:#475569;">Votre billet électronique est actif. Vous trouverez le <strong>PDF</strong> et l’image <strong>QR PNG</strong> en pièces jointes, ou vous pouvez l’ouvrir directement sur votre téléphone :</p>
          <div style="background:#F8FBFF; border:1px solid #DCE6F2; border-radius:12px; padding:14px 16px; margin-bottom:18px;">
            <div><strong>N° Billet :</strong> <code>${safeNumber}</code></div>
            <div><strong>Catégorie :</strong> ${safeTier}</div>
            <div><strong>Date :</strong> ${escapeHtml(eventDateStr)}</div>
            <div><strong>Lieu :</strong> ${safeLocation}</div>
          </div>
          ${
            qrCid
              ? `<div style="text-align:center; margin:16px 0;"><img src="cid:${escapeHtml(qrCid)}" alt="QR Code ${safeNumber}" width="180" height="180" style="border:1px solid #DCE6F2; border-radius:10px; padding:6px; background:#FFFFFF;" /></div>`
              : ''
          }
          ${
            ticketLink
              ? `<div style="text-align:center; margin:20px 0 8px;">
                  <a href="${safeLink}" style="display:inline-block; background:#FF6F61; color:#FFFFFF; text-decoration:none; font-weight:700; padding:12px 20px; border-radius:10px;">
                    Ouvrir mon billet QR sur téléphone
                  </a>
                </div>`
              : ''
          }
        </div>
      </div>
    </div>
  `;

  return { text, html };
}

export async function dispatchTicketDelivery({
  ticket,
  order = null,
  event = null,
  publicOrigin = '',
  fallbackToBuyerEmail = true,
}) {
  if (!ticket || !['valid', 'used'].includes(ticket.status) || !ticket.qr_token) {
    return { email: { delivered: false, simulated: true }, phone: { delivered: false, simulated: true } };
  }

  const baseUrl = (publicOrigin || resolvePublicOrigin()).replace(/\/+$/, '');
  const ticketLink = ticket.share_token ? `${baseUrl}/ticket/${ticket.share_token}` : '';
  const eventTitle = ticket.event_title || event?.title || 'Événement Guinévent';
  const eventStartAt = ticket.event_start_at || event?.start_at;
  const locationName = ticket.location_name || event?.location_name || '';
  const address = ticket.address || event?.address || '';
  const locationLine = address ? `${locationName} - ${address}` : locationName;
  const eventDateStr = eventStartAt ? new Date(eventStartAt).toLocaleString('fr-FR') : '-';

  let emailResult = { delivered: false, simulated: true, provider: 'none' };
  let phoneResult = { delivered: false, simulated: true, provider: 'none' };

  const targetEmail = String(
    ticket.attendee_email ||
      ticket.attendee_account_email ||
      (fallbackToBuyerEmail && !ticket.attendee_user_id ? order?.buyer_email : '') ||
      ''
  ).trim();

  // Prépare PDF + PNG uniquement si un fournisseur réel e-mail est actif hors test
  const emailConfigured = !isTestMode() && Boolean(config.resendApiKey || isSmtpConfigured());
  if (targetEmail && emailConfigured) {
    const qrCid = `qr-${ticket.id}@guinevent`;
    const [qrPngBuffer, pdfBuffer] = await Promise.all([
      QRCode.toBuffer(ticket.qr_token, { width: 320, margin: 1, errorCorrectionLevel: 'M' }),
      generateTicketPdfBuffer({
        ...ticket,
        event_title: eventTitle,
        event_start_at: eventStartAt,
        location_name: locationName,
        address,
      }),
    ]);

    const { text, html } = buildTicketEmailContent({
      ticket,
      ticketLink,
      eventTitle,
      eventDateStr,
      locationLine,
      qrCid,
    });

    const attachments = [
      {
        filename: `ticket-${ticket.ticket_number}.pdf`,
        content: pdfBuffer,
        contentType: 'application/pdf',
      },
      {
        filename: `qr-${ticket.ticket_number}.png`,
        content: qrPngBuffer,
        contentType: 'image/png',
      },
    ];
    if (!config.resendApiKey) {
      attachments.push({
        filename: `qr-inline-${ticket.ticket_number}.png`,
        content: qrPngBuffer,
        contentType: 'image/png',
        cid: qrCid,
      });
    }

    emailResult = await sendRealEmail({
      to: targetEmail,
      subject: `Votre billet QR (${ticket.ticket_number}) - ${eventTitle}`,
      text,
      html,
      attachments,
    });
  } else if (targetEmail) {
    emailResult = {
      delivered: false,
      simulated: true,
      provider: isTestMode() ? 'test' : 'none',
      reason: 'SMTP/Resend non configuré',
    };
  }

  const targetPhone = String(ticket.attendee_phone || '').trim();
  const channel = ticket.delivery_channel === 'sms' ? 'sms' : ticket.delivery_channel === 'whatsapp' ? 'whatsapp' : '';
  if (targetPhone && (channel === 'whatsapp' || channel === 'sms')) {
    const msg = `Guinévent : Bonjour ${ticket.attendee_name}, votre billet ${ticket.ticket_number} pour "${eventTitle}" est prêt. Ouvrez votre QR code ici : ${ticketLink}`;
    phoneResult = channel === 'sms'
      ? await sendRealSms({ to: targetPhone, message: msg })
      : await sendRealWhatsapp({ to: targetPhone, message: msg });
  }

  return {
    ticketId: ticket.id,
    ticketNumber: ticket.ticket_number,
    ticketLink,
    email: emailResult,
    phone: phoneResult,
  };
}

function parsePerksJson(raw) {
  try {
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function dispatchOrderDeliveries(db, orderId, publicOrigin = '') {
  const order = await db.queryOne('SELECT * FROM orders WHERE id = $1', [orderId]);
  if (!order) return [];

  const rows = await db.queryAll(
    `
      SELECT t.*, tt.name AS ticket_type_name, tt.tier AS ticket_tier, tt.perks_json AS ticket_perks_json,
        e.title AS event_title, e.start_at AS event_start_at, e.location_name, e.address,
        u_att.email AS attendee_account_email
      FROM tickets t
      JOIN ticket_types tt ON tt.id = t.ticket_type_id
      JOIN events e ON e.id = t.event_id
      LEFT JOIN users u_att ON u_att.id = t.attendee_user_id
      WHERE t.order_id = $1 AND t.status IN ('valid', 'used')
    `,
    [orderId]
  );

  const results = [];
  for (const row of rows) {
    const ticket = {
      ...row,
      ticket_tier: row.ticket_tier || 'standard',
      ticket_perks: parsePerksJson(row.ticket_perks_json),
    };
    const isOtherRegisteredUser = Boolean(
      row.attendee_user_id && order.user_id && row.attendee_user_id !== order.user_id
    );
    const res = await dispatchTicketDelivery({
      ticket,
      order,
      publicOrigin,
      fallbackToBuyerEmail: !isOtherRegisteredUser,
    });
    results.push(res);
  }
  return results;
}
