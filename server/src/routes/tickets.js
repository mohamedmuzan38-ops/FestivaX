import express from 'express';
import { getDb, withTransaction } from '../db/database.js';
import { generateQrToken } from '../utils/crypto.js';
import { generateTicketPdfBuffer } from '../utils/pdf.js';
import { getEventAccess, optionalAuth, requireAuth } from '../middleware/auth.js';
import { sendNotification } from '../services/notificationService.js';
import { dispatchTicketDelivery, resolvePublicOrigin } from '../services/deliveryService.js';
import { logAudit } from '../services/auditService.js';
import { validateGuineaPhone } from '../utils/phone.js';
import { ATTENDEE_IS_REGISTERED_SQL, parseTicketRow } from '../utils/ticketHelpers.js';

const router = express.Router();

async function loadTicketDetails(db, ticketId) {
  const row = await db.queryOne(
    `
      SELECT t.*, tt.name AS ticket_type_name, tt.tier AS ticket_tier,
        tt.description AS ticket_description, tt.perks_json AS ticket_perks_json, tt.price_cents,
        e.title AS event_title, e.start_at AS event_start_at, e.end_at AS event_end_at,
        e.location_name, e.address, o.order_number, o.buyer_email, o.user_id,
        ${ATTENDEE_IS_REGISTERED_SQL}
      FROM tickets t
      JOIN ticket_types tt ON tt.id = t.ticket_type_id
      JOIN events e ON e.id = t.event_id
      JOIN orders o ON o.id = t.order_id
      WHERE t.id = $1
    `,
    [ticketId]
  );
  return parseTicketRow(row);
}

router.get('/mine', requireAuth, async (req, res) => {
  const db = getDb();
  const userCompactPhone = String(req.user.phone || '').replace(/[\s-]+/g, '');
  const rows = await db.queryAll(
    `
      SELECT t.*, tt.name AS ticket_type_name, tt.tier AS ticket_tier,
        tt.description AS ticket_description, tt.perks_json AS ticket_perks_json, tt.price_cents,
        e.title AS event_title, e.start_at AS event_start_at, e.end_at AS event_end_at,
        e.location_name, e.address, o.order_number, o.status AS order_status, o.buyer_name,
        ${ATTENDEE_IS_REGISTERED_SQL}
      FROM tickets t
      JOIN ticket_types tt ON tt.id = t.ticket_type_id
      JOIN events e ON e.id = t.event_id
      JOIN orders o ON o.id = t.order_id
      WHERE o.user_id = $1
         OR LOWER(t.attendee_email) = $2
         OR LOWER(o.buyer_email) = $2
         OR ($3 <> '' AND COALESCE(t.attendee_phone, '') <> '' AND REPLACE(REPLACE(t.attendee_phone, ' ', ''), '-', '') = $3)
      ORDER BY e.start_at ASC, t.created_at DESC
    `,
    [req.user.id, req.user.email.toLowerCase(), userCompactPhone]
  );
  res.json({ tickets: rows.map(parseTicketRow) });
});

router.get('/lookup', async (req, res) => {
  const { orderNumber, email } = req.query;
  if (!orderNumber || !email) {
    return res.status(400).json({ error: 'Numéro de commande et e-mail requis.' });
  }
  const db = getDb();
  const rows = await db.queryAll(
    `
      SELECT t.*, tt.name AS ticket_type_name, tt.tier AS ticket_tier,
        tt.description AS ticket_description, tt.perks_json AS ticket_perks_json, tt.price_cents,
        e.title AS event_title, e.start_at AS event_start_at, e.end_at AS event_end_at,
        e.location_name, e.address, o.order_number, o.buyer_name,
        ${ATTENDEE_IS_REGISTERED_SQL}
      FROM tickets t
      JOIN ticket_types tt ON tt.id = t.ticket_type_id
      JOIN events e ON e.id = t.event_id
      JOIN orders o ON o.id = t.order_id
      WHERE o.order_number = $1 AND LOWER(o.buyer_email) = $2
    `,
    [String(orderNumber).trim().toUpperCase(), String(email).trim().toLowerCase()]
  );
  res.json({ tickets: rows.map(parseTicketRow) });
});

async function loadTicketByShareToken(db, shareToken) {
  const row = await db.queryOne(
    `
      SELECT t.id, t.ticket_number, t.order_id, t.event_id, t.ticket_type_id,
        t.attendee_name, t.attendee_email, t.attendee_phone, t.qr_token, t.share_token,
        t.is_gift, t.delivery_channel, t.status, t.scanned_at, t.created_at,
        tt.name AS ticket_type_name, tt.tier AS ticket_tier,
        tt.description AS ticket_description, tt.perks_json AS ticket_perks_json, tt.price_cents,
        e.title AS event_title, e.description AS event_description, e.category AS event_category,
        e.start_at AS event_start_at, e.end_at AS event_end_at,
        e.location_name, e.address, e.banner_url,
        u.name AS organizer_name,
        o.order_number, o.buyer_name
      FROM tickets t
      JOIN ticket_types tt ON tt.id = t.ticket_type_id
      JOIN events e ON e.id = t.event_id
      JOIN users u ON u.id = e.organizer_id
      JOIN orders o ON o.id = t.order_id
      WHERE t.share_token = $1
    `,
    [String(shareToken || '').trim()]
  );
  return parseTicketRow(row);
}

// Endpoint public en lecture seule permettant au bénéficiaire de consulter son billet sans compte
router.get('/share/:shareToken', async (req, res) => {
  const db = getDb();
  const ticket = await loadTicketByShareToken(db, req.params.shareToken);
  if (!ticket) {
    return res.status(404).json({ error: 'Lien de billet introuvable ou invalide.' });
  }
  const sessions = await db.queryAll(
    'SELECT id, title, speaker, start_at, end_at, room FROM event_sessions WHERE event_id = $1 ORDER BY start_at ASC',
    [ticket.event_id]
  );

  const safeTicket = {
    ...ticket,
    qr_token: ['valid', 'used'].includes(ticket.status) ? ticket.qr_token : null,
    sessions,
  };
  res.json({ ticket: safeTicket });
});

router.get('/share/:shareToken/pdf', async (req, res) => {
  const db = getDb();
  const ticket = await loadTicketByShareToken(db, req.params.shareToken);
  if (!ticket) {
    return res.status(404).json({ error: 'Lien de billet introuvable ou invalide.' });
  }
  if (!['valid', 'used'].includes(ticket.status)) {
    return res.status(403).json({ error: 'Ce billet n’est pas actif pour téléchargement.' });
  }
  const buffer = await generateTicketPdfBuffer(ticket);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="ticket-${ticket.ticket_number}.pdf"`);
  res.send(buffer);
});

router.get('/:id/pdf', optionalAuth, async (req, res) => {
  const db = getDb();
  const ticket = await loadTicketDetails(db, req.params.id);
  if (!ticket) return res.status(404).json({ error: 'Ticket introuvable.' });

  const buffer = await generateTicketPdfBuffer(ticket);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="ticket-${ticket.ticket_number}.pdf"`);
  res.send(buffer);
});

router.post('/:id/resend', optionalAuth, async (req, res) => {
  const db = getDb();
  const ticket = await loadTicketDetails(db, req.params.id);
  if (!ticket) return res.status(404).json({ error: 'Ticket introuvable.' });

  const targetEmail = ticket.attendee_email || ticket.buyer_email || '';
  await sendNotification(db, {
    eventId: ticket.event_id,
    userId: ticket.user_id,
    recipientEmail: targetEmail,
    type: 'ticket_resent',
    subject: `Renvoi de votre billet ${ticket.ticket_number} - ${ticket.event_title}`,
    body: `Voici à nouveau votre billet ${ticket.ticket_number} pour ${ticket.event_title}.`,
    dispatchExternal: false,
  });

  const delivery = await dispatchTicketDelivery({
    ticket,
    order: { buyer_email: ticket.buyer_email },
    publicOrigin: resolvePublicOrigin(req),
  });
  const delivered = Boolean(delivery.email?.delivered || delivery.phone?.delivered);
  const message = delivered
    ? `Billet QR (PDF + PNG) envoyé par e-mail à ${targetEmail}.`
    : delivery.email?.error
      ? `Notification enregistrée, mais l’envoi e-mail a échoué (${delivery.email.error}).`
      : `Notification enregistrée pour ${targetEmail} (configurez SMTP ou Resend dans server/.env pour l’envoi réel par e-mail).`;

  res.json({
    sent: true,
    delivered,
    simulated: !delivered,
    email: targetEmail,
    delivery,
    message,
  });
});

router.post('/:id/transfer', requireAuth, async (req, res) => {
  const { attendeeName, attendeeEmail, attendeePhone = '' } = req.body || {};
  if (!attendeeName || !attendeeEmail) {
    return res.status(400).json({ error: 'Nom et e-mail du nouveau titulaire requis.' });
  }
  const phoneCheck = validateGuineaPhone(attendeePhone, { required: false });
  if (!phoneCheck.valid) {
    return res.status(400).json({ error: phoneCheck.error });
  }
  const db = getDb();
  const ticket = await loadTicketDetails(db, req.params.id);
  if (!ticket) return res.status(404).json({ error: 'Ticket introuvable.' });

  const access = await getEventAccess(db, ticket.event_id, req.user);
  const isOwner =
    req.user.id === ticket.user_id ||
    req.user.email.toLowerCase() === ticket.buyer_email.toLowerCase() ||
    req.user.email.toLowerCase() === ticket.attendee_email.toLowerCase();

  if (!isOwner && !access.isCoOrganizer) {
    return res.status(403).json({ error: 'Vous ne pouvez pas transférer ce billet.' });
  }
  if (ticket.status !== 'valid') {
    return res.status(400).json({ error: 'Seul un billet valide peut être transféré.' });
  }

  const newEmail = String(attendeeEmail).trim().toLowerCase();
  const newQrToken = generateQrToken(ticket.id, ticket.event_id);

  await withTransaction(db, async (tx) => {
    await tx.execute(
      `
        UPDATE tickets
        SET attendee_name = $1, attendee_email = $2, attendee_phone = $3, qr_token = $4
        WHERE id = $5
      `,
      [String(attendeeName).trim(), newEmail, phoneCheck.normalized, newQrToken, ticket.id]
    );

    await sendNotification(tx, {
      eventId: ticket.event_id,
      recipientEmail: newEmail,
      type: 'ticket_transferred',
      subject: `Un billet vous a été transféré - ${ticket.event_title}`,
      body: `${ticket.attendee_name} vous a transféré le billet ${ticket.ticket_number} pour ${ticket.event_title}. Un nouveau QR code a été généré.`,
    });

    await logAudit(tx, {
      actorId: req.user.id,
      actorEmail: req.user.email,
      action: 'TICKET_TRANSFERRED',
      targetType: 'ticket',
      targetId: ticket.id,
      details: { from: ticket.attendee_email, to: newEmail },
      ipAddress: req.ip,
    });
  });

  const updatedTicket = await loadTicketDetails(db, ticket.id);
  const delivery = await dispatchTicketDelivery({
    ticket: updatedTicket,
    order: { buyer_email: updatedTicket?.buyer_email },
    publicOrigin: resolvePublicOrigin(req),
    fallbackToBuyerEmail: false,
  });

  res.json({ ticket: updatedTicket, delivery });
});

router.post('/:id/invalidate', requireAuth, async (req, res) => {
  const { reason = 'Invalidation manuelle' } = req.body || {};
  const db = getDb();
  const ticket = await loadTicketDetails(db, req.params.id);
  if (!ticket) return res.status(404).json({ error: 'Ticket introuvable.' });

  const access = await getEventAccess(db, ticket.event_id, req.user);
  if (!access.isCoOrganizer) return res.status(403).json({ error: 'Accès refusé.' });

  await db.execute("UPDATE tickets SET status = 'invalidated' WHERE id = $1", [ticket.id]);
  await logAudit(db, {
    actorId: req.user.id,
    actorEmail: req.user.email,
    action: 'TICKET_INVALIDATED',
    targetType: 'ticket',
    targetId: ticket.id,
    details: { reason },
    ipAddress: req.ip,
  });

  const updatedTicket = await loadTicketDetails(db, ticket.id);
  const delivery = await dispatchTicketDelivery({
    ticket: updatedTicket,
    order: { buyer_email: updatedTicket?.buyer_email },
    publicOrigin: resolvePublicOrigin(req),
    fallbackToBuyerEmail: false,
  });

  res.json({ ticket: updatedTicket, delivery });
});

export default router;
