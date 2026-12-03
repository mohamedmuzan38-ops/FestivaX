import express from 'express';
import { getDb, withTransaction } from '../db/database.js';
import { generateId } from '../utils/crypto.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { logAudit } from '../services/auditService.js';
import { sendNotification } from '../services/notificationService.js';

const router = express.Router();

router.post('/disputes', requireAuth, (req, res) => {
  const { orderId, reason } = req.body || {};
  if (!orderId || !reason) return res.status(400).json({ error: 'Commande et motif requis.' });

  const db = getDb();
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  if (!order) return res.status(404).json({ error: 'Commande introuvable.' });

  const id = generateId('dsp');
  db.prepare('INSERT INTO disputes (id, order_id, user_id, reason) VALUES (?, ?, ?, ?)').run(
    id,
    orderId,
    req.user.id,
    String(reason).trim()
  );
  res.status(201).json({ dispute: db.prepare('SELECT * FROM disputes WHERE id = ?').get(id) });
});

router.get('/overview', requireAuth, requireRole('admin'), (_req, res) => {
  const db = getDb();
  const users = db
    .prepare('SELECT id, name, email, phone, role, status, email_verified, created_at FROM users ORDER BY created_at DESC')
    .all();
  const events = db
    .prepare(`
      SELECT e.*, u.name AS organizer_name,
        (SELECT COUNT(*) FROM tickets t WHERE t.event_id = e.id AND t.status IN ('valid', 'used')) AS sold_tickets
      FROM events e
      JOIN users u ON u.id = e.organizer_id
      ORDER BY e.created_at DESC
    `)
    .all();
  const disputes = db
    .prepare(`
      SELECT d.*, o.order_number, o.total_cents, u.email AS user_email
      FROM disputes d
      JOIN orders o ON o.id = d.order_id
      LEFT JOIN users u ON u.id = d.user_id
      ORDER BY d.created_at DESC
    `)
    .all();
  const settingsRows = db.prepare('SELECT * FROM platform_settings').all();
  const settings = Object.fromEntries(settingsRows.map((s) => [s.key, s.value]));
  const auditLogs = db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 60').all();
  const notifications = db.prepare('SELECT * FROM notifications ORDER BY created_at DESC LIMIT 40').all();

  res.json({ users, events, disputes, settings, auditLogs, notifications });
});

router.patch('/users/:id', requireAuth, requireRole('admin'), (req, res) => {
  const { status, role } = req.body || {};
  const db = getDb();
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!user) return res.status(404).json({ error: 'Utilisateur introuvable.' });

  db.prepare('UPDATE users SET status = COALESCE(?, status), role = COALESCE(?, role) WHERE id = ?').run(
    status || null,
    role || null,
    req.params.id
  );

  logAudit(db, {
    actorId: req.user.id,
    actorEmail: req.user.email,
    action: 'ADMIN_USER_UPDATED',
    targetType: 'user',
    targetId: req.params.id,
    details: { status, role },
    ipAddress: req.ip,
  });

  res.json({ user: db.prepare('SELECT id, name, email, role, status FROM users WHERE id = ?').get(req.params.id) });
});

router.patch('/events/:id', requireAuth, requireRole('admin'), (req, res) => {
  const { status } = req.body || {};
  if (!['draft', 'published', 'unpublished', 'cancelled'].includes(status)) {
    return res.status(400).json({ error: 'Statut invalide.' });
  }
  const db = getDb();
  const event = db.prepare('SELECT * FROM events WHERE id = ?').get(req.params.id);
  if (!event) return res.status(404).json({ error: 'Événement introuvable.' });

  withTransaction(db, () => {
    db.prepare("UPDATE events SET status = ?, updated_at = datetime('now') WHERE id = ?").run(status, req.params.id);

    if (status === 'cancelled') {
      const attendees = db
        .prepare("SELECT DISTINCT attendee_email, attendee_name FROM tickets WHERE event_id = ? AND status IN ('valid', 'reserved', 'pending')")
        .all(req.params.id);

      db.prepare("UPDATE tickets SET status = 'cancelled' WHERE event_id = ? AND status IN ('valid', 'reserved', 'pending')").run(req.params.id);
      db.prepare("UPDATE orders SET status = 'cancelled', updated_at = datetime('now') WHERE event_id = ? AND status IN ('reserved', 'pending_approval', 'paid')").run(req.params.id);

      for (const att of attendees) {
        sendNotification(db, {
          eventId: req.params.id,
          recipientEmail: att.attendee_email,
          type: 'event_cancelled',
          subject: `Annulation : ${event.title}`,
          body: `Bonjour ${att.attendee_name}, l'événement "${event.title}" a été annulé par l'administration.`,
        });
      }
    }

    logAudit(db, {
      actorId: req.user.id,
      actorEmail: req.user.email,
      action: 'ADMIN_EVENT_MODERATED',
      targetType: 'event',
      targetId: req.params.id,
      details: { from: event.status, to: status },
      ipAddress: req.ip,
    });
  });
  res.json({ updated: true });
});

router.delete('/events/:id', requireAuth, requireRole('admin'), (req, res) => {
  const db = getDb();
  const event = db.prepare('SELECT id, title, organizer_id, status FROM events WHERE id = ?').get(req.params.id);
  if (!event) return res.status(404).json({ error: 'Événement introuvable.' });

  withTransaction(db, () => {
    db.prepare('DELETE FROM events WHERE id = ?').run(req.params.id);
    logAudit(db, {
      actorId: req.user.id,
      actorEmail: req.user.email,
      action: 'ADMIN_EVENT_DELETED',
      targetType: 'event',
      targetId: req.params.id,
      details: { title: event.title, organizerId: event.organizer_id, previousStatus: event.status },
      ipAddress: req.ip,
    });
  });

  res.json({ deleted: true });
});

router.put('/settings', requireAuth, requireRole('admin'), (req, res) => {
  const db = getDb();
  const entries = Object.entries(req.body || {});
  const upsert = db.prepare(`
    INSERT INTO platform_settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);
  for (const [k, v] of entries) {
    upsert.run(String(k), String(v));
  }
  logAudit(db, {
    actorId: req.user.id,
    actorEmail: req.user.email,
    action: 'ADMIN_SETTINGS_UPDATED',
    targetType: 'settings',
    details: req.body,
    ipAddress: req.ip,
  });
  const rows = db.prepare('SELECT * FROM platform_settings').all();
  res.json({ settings: Object.fromEntries(rows.map((r) => [r.key, r.value])) });
});

router.patch('/disputes/:id', requireAuth, requireRole('admin'), (req, res) => {
  const { status, resolutionNote = '' } = req.body || {};
  if (!['approved', 'rejected'].includes(status)) {
    return res.status(400).json({ error: 'Statut de résolution invalide.' });
  }
  const db = getDb();
  const dispute = db.prepare('SELECT * FROM disputes WHERE id = ?').get(req.params.id);
  if (!dispute) return res.status(404).json({ error: 'Litige introuvable.' });

  withTransaction(db, () => {
    db.prepare(`
      UPDATE disputes SET status = ?, resolution_note = ?, resolved_at = datetime('now') WHERE id = ?
    `).run(status, resolutionNote, dispute.id);

    if (status === 'approved') {
      db.prepare("UPDATE orders SET status = 'refunded', updated_at = datetime('now') WHERE id = ?").run(dispute.order_id);
      db.prepare("UPDATE tickets SET status = 'refunded' WHERE order_id = ?").run(dispute.order_id);
      db.prepare("UPDATE payments SET status = 'refunded', updated_at = datetime('now') WHERE order_id = ?").run(dispute.order_id);
    }

    logAudit(db, {
      actorId: req.user.id,
      actorEmail: req.user.email,
      action: 'ADMIN_DISPUTE_RESOLVED',
      targetType: 'dispute',
      targetId: dispute.id,
      details: { status, resolutionNote },
      ipAddress: req.ip,
    });
  });

  res.json({ dispute: db.prepare('SELECT * FROM disputes WHERE id = ?').get(dispute.id) });
});

export default router;
