import express from 'express';
import { getDb, withTransaction } from '../db/database.js';
import { generateQrToken } from '../utils/crypto.js';
import { generateTicketPdfBuffer } from '../utils/pdf.js';
import { getEventAccess, optionalAuth, requireAuth } from '../middleware/auth.js';
import { sendNotification } from '../services/notificationService.js';
import { logAudit } from '../services/auditService.js';

const router = express.Router();

function parseTicketRow(row) {
  if (!row) return row;
  let perks = [];
  try {
    perks = JSON.parse(row.ticket_perks_json || '[]');
  } catch {
    perks = [];
  }
  return {
    ...row,
    ticket_tier: row.ticket_tier || 'standard',
    ticket_perks: Array.isArray(perks) ? perks : [],
  };
}

function loadTicketDetails(db, ticketId) {
  const row = db
    .prepare(`
      SELECT t.*, tt.name AS ticket_type_name, tt.tier AS ticket_tier,
        tt.description AS ticket_description, tt.perks_json AS ticket_perks_json, tt.price_cents,
        e.title AS event_title, e.start_at AS event_start_at, e.end_at AS event_end_at,
        e.location_name, e.address, o.order_number, o.buyer_email, o.user_id
      FROM tickets t
      JOIN ticket_types tt ON tt.id = t.ticket_type_id
      JOIN events e ON e.id = t.event_id
      JOIN orders o ON o.id = t.order_id
      WHERE t.id = ?
    `)
    .get(ticketId);
  return parseTicketRow(row);
}

router.get('/mine', requireAuth, (req, res) => {
  const db = getDb();
  const tickets = db
    .prepare(`
      SELECT t.*, tt.name AS ticket_type_name, tt.tier AS ticket_tier,
        tt.description AS ticket_description, tt.perks_json AS ticket_perks_json, tt.price_cents,
        e.title AS event_title, e.start_at AS event_start_at, e.end_at AS event_end_at,
        e.location_name, e.address, o.order_number, o.status AS order_status, o.buyer_name
      FROM tickets t
      JOIN ticket_types tt ON tt.id = t.ticket_type_id
      JOIN events e ON e.id = t.event_id
      JOIN orders o ON o.id = t.order_id
      WHERE o.user_id = ? OR LOWER(t.attendee_email) = ? OR LOWER(o.buyer_email) = ?
      ORDER BY e.start_at ASC, t.created_at DESC
    `)
    .all(req.user.id, req.user.email.toLowerCase(), req.user.email.toLowerCase())
    .map(parseTicketRow);
  res.json({ tickets });
});

router.get('/lookup', (req, res) => {
  const { orderNumber, email } = req.query;
  if (!orderNumber || !email) {
    return res.status(400).json({ error: 'Numéro de commande et e-mail requis.' });
  }
  const db = getDb();
  const tickets = db
    .prepare(`
      SELECT t.*, tt.name AS ticket_type_name, tt.tier AS ticket_tier,
        tt.description AS ticket_description, tt.perks_json AS ticket_perks_json, tt.price_cents,
        e.title AS event_title, e.start_at AS event_start_at, e.end_at AS event_end_at,
        e.location_name, e.address, o.order_number, o.buyer_name
      FROM tickets t
      JOIN ticket_types tt ON tt.id = t.ticket_type_id
      JOIN events e ON e.id = t.event_id
      JOIN orders o ON o.id = t.order_id
      WHERE o.order_number = ? AND LOWER(o.buyer_email) = ?
    `)
    .all(String(orderNumber).trim().toUpperCase(), String(email).trim().toLowerCase())
    .map(parseTicketRow);
  res.json({ tickets });
});

function loadTicketByShareToken(db, shareToken) {
  const row = db
    .prepare(`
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
      WHERE t.share_token = ?
    `)
    .get(String(shareToken || '').trim());
  return parseTicketRow(row);
}

// Endpoint public en lecture seule permettant au bénéficiaire de consulter son billet sans compte
router.get('/share/:shareToken', (req, res) => {
  const db = getDb();
  const ticket = loadTicketByShareToken(db, req.params.shareToken);
  if (!ticket) {
    return res.status(404).json({ error: 'Lien de billet introuvable ou invalide.' });
  }
  const sessions = db
    .prepare('SELECT id, title, speaker, start_at, end_at, room FROM event_sessions WHERE event_id = ? ORDER BY start_at ASC')
    .all(ticket.event_id);

  const safeTicket = {
    ...ticket,
    qr_token: ['valid', 'used'].includes(ticket.status) ? ticket.qr_token : null,
    sessions,
  };
  res.json({ ticket: safeTicket });
});

router.get('/share/:shareToken/pdf', async (req, res) => {
  const db = getDb();
  const ticket = loadTicketByShareToken(db, req.params.shareToken);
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
  const ticket = loadTicketDetails(db, req.params.id);
  if (!ticket) return res.status(404).json({ error: 'Ticket introuvable.' });

  const buffer = await generateTicketPdfBuffer(ticket);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="ticket-${ticket.ticket_number}.pdf"`);
  res.send(buffer);
});

router.post('/:id/resend', optionalAuth, (req, res) => {
  const db = getDb();
  const ticket = loadTicketDetails(db, req.params.id);
  if (!ticket) return res.status(404).json({ error: 'Ticket introuvable.' });

  sendNotification(db, {
    eventId: ticket.event_id,
    userId: ticket.user_id,
    recipientEmail: ticket.attendee_email,
    type: 'ticket_resent',
    subject: `Renvoi de votre billet ${ticket.ticket_number} - ${ticket.event_title}`,
    body: `Voici à nouveau votre billet ${ticket.ticket_number} pour ${ticket.event_title}.`,
  });

  res.json({ sent: true, email: ticket.attendee_email });
});

router.post('/:id/transfer', requireAuth, (req, res) => {
  const { attendeeName, attendeeEmail, attendeePhone = '' } = req.body || {};
  if (!attendeeName || !attendeeEmail) {
    return res.status(400).json({ error: 'Nom et e-mail du nouveau titulaire requis.' });
  }
  const db = getDb();
  const ticket = loadTicketDetails(db, req.params.id);
  if (!ticket) return res.status(404).json({ error: 'Ticket introuvable.' });

  const access = getEventAccess(db, ticket.event_id, req.user);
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

  withTransaction(db, () => {
    db.prepare(`
      UPDATE tickets
      SET attendee_name = ?, attendee_email = ?, attendee_phone = ?, qr_token = ?
      WHERE id = ?
    `).run(String(attendeeName).trim(), newEmail, attendeePhone, newQrToken, ticket.id);

    sendNotification(db, {
      eventId: ticket.event_id,
      recipientEmail: newEmail,
      type: 'ticket_transferred',
      subject: `Un billet vous a été transféré - ${ticket.event_title}`,
      body: `${ticket.attendee_name} vous a transféré le billet ${ticket.ticket_number} pour ${ticket.event_title}. Un nouveau QR code a été généré.`,
    });

    logAudit(db, {
      actorId: req.user.id,
      actorEmail: req.user.email,
      action: 'TICKET_TRANSFERRED',
      targetType: 'ticket',
      targetId: ticket.id,
      details: { from: ticket.attendee_email, to: newEmail },
      ipAddress: req.ip,
    });
  });

  res.json({ ticket: loadTicketDetails(db, ticket.id) });
});

router.post('/:id/invalidate', requireAuth, (req, res) => {
  const { reason = 'Invalidation manuelle' } = req.body || {};
  const db = getDb();
  const ticket = loadTicketDetails(db, req.params.id);
  if (!ticket) return res.status(404).json({ error: 'Ticket introuvable.' });

  const access = getEventAccess(db, ticket.event_id, req.user);
  if (!access.isCoOrganizer) return res.status(403).json({ error: 'Accès refusé.' });

  db.prepare("UPDATE tickets SET status = 'invalidated' WHERE id = ?").run(ticket.id);
  logAudit(db, {
    actorId: req.user.id,
    actorEmail: req.user.email,
    action: 'TICKET_INVALIDATED',
    targetType: 'ticket',
    targetId: ticket.id,
    details: { reason },
    ipAddress: req.ip,
  });

  res.json({ ticket: loadTicketDetails(db, ticket.id) });
});

export default router;
