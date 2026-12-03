import express from 'express';
import { getDb } from '../db/database.js';
import { getEventAccess, requireAuth } from '../middleware/auth.js';
import { toCsv } from '../utils/csv.js';
import { sendNotification } from '../services/notificationService.js';
import { logAudit } from '../services/auditService.js';

const router = express.Router();

router.get('/events/:eventId', requireAuth, (req, res) => {
  const db = getDb();
  const access = getEventAccess(db, req.params.eventId, req.user);
  if (access.notFound) return res.status(404).json({ error: 'Événement introuvable.' });
  if (!access.isCoOrganizer) return res.status(403).json({ error: 'Accès refusé.' });

  const event = db.prepare('SELECT * FROM events WHERE id = ?').get(req.params.eventId);

  const ticketStats = db
    .prepare(`
      SELECT
        COUNT(*) AS total_tickets,
        SUM(CASE WHEN status = 'valid' THEN 1 ELSE 0 END) AS valid_count,
        SUM(CASE WHEN status = 'used' THEN 1 ELSE 0 END) AS used_count,
        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending_count,
        SUM(CASE WHEN status IN ('cancelled', 'invalidated', 'refunded') THEN 1 ELSE 0 END) AS cancelled_count
      FROM tickets
      WHERE event_id = ?
    `)
    .get(req.params.eventId);

  const revenueRow = db
    .prepare(`
      SELECT COALESCE(SUM(total_cents), 0) AS revenue_cents,
        COUNT(*) AS paid_orders_count
      FROM orders
      WHERE event_id = ? AND status = 'paid'
    `)
    .get(req.params.eventId);

  const byType = db
    .prepare(`
      SELECT id, name, category, price_cents, quantity_total, quantity_sold, quantity_reserved,
        (quantity_sold * price_cents) AS revenue_cents
      FROM ticket_types
      WHERE event_id = ?
    `)
    .all(req.params.eventId);

  const timeline = db
    .prepare(`
      SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS count
      FROM tickets
      WHERE event_id = ? AND status IN ('valid', 'used', 'pending')
      GROUP BY substr(created_at, 1, 10)
      ORDER BY day ASC
    `)
    .all(req.params.eventId);

  const recentScans = db
    .prepare(`
      SELECT s.*, t.ticket_number, t.attendee_name, u.name AS agent_name
      FROM scans s
      LEFT JOIN tickets t ON t.id = s.ticket_id
      LEFT JOIN users u ON u.id = s.agent_id
      WHERE s.event_id = ?
      ORDER BY s.scanned_at DESC
      LIMIT 25
    `)
    .all(req.params.eventId);

  const orders = db
    .prepare(`
      SELECT o.*, p.receipt_number, p.status AS payment_status
      FROM orders o
      LEFT JOIN payments p ON p.order_id = o.id
      WHERE o.event_id = ?
      ORDER BY o.created_at DESC
      LIMIT 100
    `)
    .all(req.params.eventId);

  const attendees = db
    .prepare(`
      SELECT t.*, tt.name AS ticket_type_name, o.order_number, o.status AS order_status
      FROM tickets t
      JOIN ticket_types tt ON tt.id = t.ticket_type_id
      JOIN orders o ON o.id = t.order_id
      WHERE t.event_id = ?
      ORDER BY t.created_at DESC
      LIMIT 200
    `)
    .all(req.params.eventId);

  const waitlist = db
    .prepare('SELECT * FROM waitlist WHERE event_id = ? ORDER BY created_at ASC')
    .all(req.params.eventId);

  const activeSold = (ticketStats.valid_count || 0) + (ticketStats.used_count || 0);
  const fillRate = event.max_capacity > 0 ? Math.round((activeSold / event.max_capacity) * 100) : 0;

  res.json({
    kpis: {
      maxCapacity: event.max_capacity,
      soldCount: activeSold,
      checkedInCount: ticketStats.used_count || 0,
      absentCount: ticketStats.valid_count || 0,
      pendingCount: ticketStats.pending_count || 0,
      cancelledCount: ticketStats.cancelled_count || 0,
      revenueCents: revenueRow.revenue_cents || 0,
      paidOrdersCount: revenueRow.paid_orders_count || 0,
      fillRate,
      waitlistCount: waitlist.filter((w) => w.status === 'waiting').length,
    },
    byType,
    timeline,
    recentScans,
    orders,
    attendees,
    waitlist,
  });
});

router.get('/events/:eventId/export', requireAuth, (req, res) => {
  const db = getDb();
  const access = getEventAccess(db, req.params.eventId, req.user);
  if (access.notFound) return res.status(404).json({ error: 'Événement introuvable.' });
  if (!access.isCoOrganizer) return res.status(403).json({ error: 'Accès refusé.' });

  const type = req.query.type || 'attendees';
  let csv = '';

  if (type === 'payments') {
    const rows = db
      .prepare(`
        SELECT o.order_number, o.buyer_name, o.buyer_email, o.total_cents, o.currency, o.status, o.payment_method, p.receipt_number, o.created_at
        FROM orders o
        LEFT JOIN payments p ON p.order_id = o.id
        WHERE o.event_id = ?
        ORDER BY o.created_at DESC
      `)
      .all(req.params.eventId)
      .map((r) => ({
        ...r,
        total_formatted: r.currency === 'GNF' ? String(r.total_cents) : (r.total_cents / 100).toFixed(2),
      }));

    csv = toCsv(
      [
        { key: 'order_number', label: 'Commande' },
        { key: 'buyer_name', label: 'Acheteur' },
        { key: 'buyer_email', label: 'E-mail' },
        { key: 'total_formatted', label: 'Montant' },
        { key: 'currency', label: 'Devise' },
        { key: 'payment_method', label: 'Méthode' },
        { key: 'status', label: 'Statut' },
        { key: 'receipt_number', label: 'Reçu' },
        { key: 'created_at', label: 'Date' },
      ],
      rows
    );
  } else if (type === 'scans') {
    const rows = db
      .prepare(`
        SELECT s.scanned_at, s.result, s.entry_point, t.ticket_number, t.attendee_name, u.name AS agent_name
        FROM scans s
        LEFT JOIN tickets t ON t.id = s.ticket_id
        LEFT JOIN users u ON u.id = s.agent_id
        WHERE s.event_id = ?
        ORDER BY s.scanned_at DESC
      `)
      .all(req.params.eventId);

    csv = toCsv(
      [
        { key: 'scanned_at', label: 'Date/Heure' },
        { key: 'ticket_number', label: 'Numéro Billet' },
        { key: 'attendee_name', label: 'Participant' },
        { key: 'result', label: 'Résultat' },
        { key: 'entry_point', label: "Point d'entrée" },
        { key: 'agent_name', label: 'Agent' },
      ],
      rows
    );
  } else {
    const rows = db
      .prepare(`
        SELECT t.ticket_number, t.attendee_name, t.attendee_email, t.attendee_phone, tt.name AS ticket_type, t.status, t.scanned_at, t.entry_point
        FROM tickets t
        JOIN ticket_types tt ON tt.id = t.ticket_type_id
        WHERE t.event_id = ?
        ORDER BY t.created_at DESC
      `)
      .all(req.params.eventId);

    csv = toCsv(
      [
        { key: 'ticket_number', label: 'Numéro Billet' },
        { key: 'attendee_name', label: 'Nom' },
        { key: 'attendee_email', label: 'E-mail' },
        { key: 'attendee_phone', label: 'Téléphone' },
        { key: 'ticket_type', label: 'Type' },
        { key: 'status', label: 'Statut' },
        { key: 'scanned_at', label: 'Scanné le' },
        { key: 'entry_point', label: "Point d'entrée" },
      ],
      rows
    );
  }

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="export-${type}-${req.params.eventId}.csv"`);
  res.send(csv);
});

router.post('/events/:eventId/broadcast', requireAuth, (req, res) => {
  const { subject, body } = req.body || {};
  if (!subject || !body) return res.status(400).json({ error: 'Objet et message requis.' });

  const db = getDb();
  const access = getEventAccess(db, req.params.eventId, req.user);
  if (access.notFound) return res.status(404).json({ error: 'Événement introuvable.' });
  if (!access.isCoOrganizer) return res.status(403).json({ error: 'Accès refusé.' });

  const recipients = db
    .prepare("SELECT DISTINCT attendee_email FROM tickets WHERE event_id = ? AND status IN ('valid', 'used')")
    .all(req.params.eventId);

  for (const r of recipients) {
    sendNotification(db, {
      eventId: req.params.eventId,
      recipientEmail: r.attendee_email,
      type: 'organizer_broadcast',
      subject,
      body,
    });
  }

  logAudit(db, {
    actorId: req.user.id,
    actorEmail: req.user.email,
    action: 'BROADCAST_SENT',
    targetType: 'event',
    targetId: req.params.eventId,
    details: { recipientCount: recipients.length, subject },
    ipAddress: req.ip,
  });

  res.json({ sentCount: recipients.length });
});

export default router;
