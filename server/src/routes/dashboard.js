import express from 'express';
import { getDb } from '../db/database.js';
import { getEventAccess, requireAuth } from '../middleware/auth.js';
import { toCsv } from '../utils/csv.js';
import { sendNotification } from '../services/notificationService.js';
import { logAudit } from '../services/auditService.js';

const router = express.Router();

router.get('/events/:eventId', requireAuth, async (req, res) => {
  const db = getDb();
  const access = await getEventAccess(db, req.params.eventId, req.user);
  if (access.notFound) return res.status(404).json({ error: 'Événement introuvable.' });
  if (!access.isCoOrganizer) return res.status(403).json({ error: 'Accès refusé.' });

  const event = await db.queryOne('SELECT * FROM events WHERE id = $1', [req.params.eventId]);

  const ticketStats = await db.queryOne(
    `
      SELECT
        COUNT(*)::int AS total_tickets,
        COALESCE(SUM(CASE WHEN status = 'valid' THEN 1 ELSE 0 END), 0)::int AS valid_count,
        COALESCE(SUM(CASE WHEN status = 'used' THEN 1 ELSE 0 END), 0)::int AS used_count,
        COALESCE(SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END), 0)::int AS pending_count,
        COALESCE(SUM(CASE WHEN status IN ('cancelled', 'invalidated', 'refunded') THEN 1 ELSE 0 END), 0)::int AS cancelled_count
      FROM tickets
      WHERE event_id = $1
    `,
    [req.params.eventId]
  );

  const revenueRow = await db.queryOne(
    `
      SELECT COALESCE(SUM(total_cents), 0)::bigint AS revenue_cents,
        COUNT(*)::int AS paid_orders_count
      FROM orders
      WHERE event_id = $1 AND status = 'paid'
    `,
    [req.params.eventId]
  );

  const byType = await db.queryAll(
    `
      SELECT id, name, category, price_cents, quantity_total, quantity_sold, quantity_reserved,
        (quantity_sold::bigint * price_cents::bigint) AS revenue_cents
      FROM ticket_types
      WHERE event_id = $1
    `,
    [req.params.eventId]
  );

  const timeline = await db.queryAll(
    `
      SELECT TO_CHAR(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, COUNT(*)::int AS count
      FROM tickets
      WHERE event_id = $1 AND status IN ('valid', 'used', 'pending')
      GROUP BY day
      ORDER BY day ASC
    `,
    [req.params.eventId]
  );

  const recentScans = await db.queryAll(
    `
      SELECT s.*, t.ticket_number, t.attendee_name, u.name AS agent_name
      FROM scans s
      LEFT JOIN tickets t ON t.id = s.ticket_id
      LEFT JOIN users u ON u.id = s.agent_id
      WHERE s.event_id = $1
      ORDER BY s.scanned_at DESC
      LIMIT 25
    `,
    [req.params.eventId]
  );

  const orders = await db.queryAll(
    `
      SELECT o.*, p.receipt_number, p.status AS payment_status
      FROM orders o
      LEFT JOIN payments p ON p.order_id = o.id
      WHERE o.event_id = $1
      ORDER BY o.created_at DESC
      LIMIT 100
    `,
    [req.params.eventId]
  );

  const attendees = await db.queryAll(
    `
      SELECT t.*, tt.name AS ticket_type_name, o.order_number, o.status AS order_status
      FROM tickets t
      JOIN ticket_types tt ON tt.id = t.ticket_type_id
      JOIN orders o ON o.id = t.order_id
      WHERE t.event_id = $1
      ORDER BY t.created_at DESC
      LIMIT 200
    `,
    [req.params.eventId]
  );

  const waitlist = await db.queryAll(
    'SELECT * FROM waitlist WHERE event_id = $1 ORDER BY created_at ASC',
    [req.params.eventId]
  );

  const activeSold = Number(ticketStats.valid_count || 0) + Number(ticketStats.used_count || 0);
  const fillRate = event.max_capacity > 0 ? Math.round((activeSold / event.max_capacity) * 100) : 0;

  res.json({
    kpis: {
      maxCapacity: event.max_capacity,
      soldCount: activeSold,
      checkedInCount: Number(ticketStats.used_count || 0),
      absentCount: Number(ticketStats.valid_count || 0),
      pendingCount: Number(ticketStats.pending_count || 0),
      cancelledCount: Number(ticketStats.cancelled_count || 0),
      revenueCents: Number(revenueRow.revenue_cents || 0),
      paidOrdersCount: Number(revenueRow.paid_orders_count || 0),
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

router.get('/events/:eventId/export', requireAuth, async (req, res) => {
  const db = getDb();
  const access = await getEventAccess(db, req.params.eventId, req.user);
  if (access.notFound) return res.status(404).json({ error: 'Événement introuvable.' });
  if (!access.isCoOrganizer) return res.status(403).json({ error: 'Accès refusé.' });

  const type = req.query.type || 'attendees';
  let csv = '';

  if (type === 'payments') {
    const rawRows = await db.queryAll(
      `
        SELECT o.order_number, o.buyer_name, o.buyer_email, o.total_cents, o.currency, o.status, o.payment_method, p.receipt_number, o.created_at
        FROM orders o
        LEFT JOIN payments p ON p.order_id = o.id
        WHERE o.event_id = $1
        ORDER BY o.created_at DESC
      `,
      [req.params.eventId]
    );
    const rows = rawRows.map((r) => ({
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
    const rows = await db.queryAll(
      `
        SELECT s.scanned_at, s.result, s.entry_point, t.ticket_number, t.attendee_name, u.name AS agent_name
        FROM scans s
        LEFT JOIN tickets t ON t.id = s.ticket_id
        LEFT JOIN users u ON u.id = s.agent_id
        WHERE s.event_id = $1
        ORDER BY s.scanned_at DESC
      `,
      [req.params.eventId]
    );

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
    const rows = await db.queryAll(
      `
        SELECT t.ticket_number, t.attendee_name, t.attendee_email, t.attendee_phone, tt.name AS ticket_type, t.status, t.scanned_at, t.entry_point
        FROM tickets t
        JOIN ticket_types tt ON tt.id = t.ticket_type_id
        WHERE t.event_id = $1
        ORDER BY t.created_at DESC
      `,
      [req.params.eventId]
    );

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

router.post('/events/:eventId/broadcast', requireAuth, async (req, res) => {
  const { subject, body } = req.body || {};
  if (!subject || !body) return res.status(400).json({ error: 'Objet et message requis.' });

  const db = getDb();
  const access = await getEventAccess(db, req.params.eventId, req.user);
  if (access.notFound) return res.status(404).json({ error: 'Événement introuvable.' });
  if (!access.isCoOrganizer) return res.status(403).json({ error: 'Accès refusé.' });

  const recipients = await db.queryAll(
    "SELECT DISTINCT attendee_email FROM tickets WHERE event_id = $1 AND status IN ('valid', 'used')",
    [req.params.eventId]
  );

  for (const r of recipients) {
    await sendNotification(db, {
      eventId: req.params.eventId,
      recipientEmail: r.attendee_email,
      type: 'organizer_broadcast',
      subject,
      body,
    });
  }

  await logAudit(db, {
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
