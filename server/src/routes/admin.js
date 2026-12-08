import express from 'express';
import { getDb, withTransaction } from '../db/database.js';
import { generateId } from '../utils/crypto.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { logAudit } from '../services/auditService.js';
import { sendNotification } from '../services/notificationService.js';

const router = express.Router();

router.post('/disputes', requireAuth, async (req, res) => {
  const { orderId, reason } = req.body || {};
  if (!orderId || !reason) return res.status(400).json({ error: 'Commande et motif requis.' });

  const db = getDb();
  const order = await db.queryOne('SELECT * FROM orders WHERE id = $1', [orderId]);
  if (!order) return res.status(404).json({ error: 'Commande introuvable.' });

  const id = generateId('dsp');
  await db.execute(
    'INSERT INTO disputes (id, order_id, user_id, reason) VALUES ($1, $2, $3, $4)',
    [id, orderId, req.user.id, String(reason).trim()]
  );
  const dispute = await db.queryOne('SELECT * FROM disputes WHERE id = $1', [id]);
  res.status(201).json({ dispute });
});

router.get('/overview', requireAuth, requireRole('admin'), async (_req, res) => {
  const db = getDb();
  const users = await db.queryAll(
    'SELECT id, name, email, phone, role, status, email_verified, created_at FROM users ORDER BY created_at DESC'
  );
  const events = await db.queryAll(
    `
      SELECT e.*, u.name AS organizer_name,
        (SELECT COUNT(*)::int FROM tickets t WHERE t.event_id = e.id AND t.status IN ('valid', 'used')) AS sold_tickets
      FROM events e
      JOIN users u ON u.id = e.organizer_id
      ORDER BY e.created_at DESC
    `
  );
  const disputes = await db.queryAll(
    `
      SELECT d.*, o.order_number, o.total_cents, u.email AS user_email
      FROM disputes d
      JOIN orders o ON o.id = d.order_id
      LEFT JOIN users u ON u.id = d.user_id
      ORDER BY d.created_at DESC
    `
  );
  const settingsRows = await db.queryAll('SELECT * FROM platform_settings');
  const settings = Object.fromEntries(settingsRows.map((s) => [s.key, s.value]));
  const auditLogs = await db.queryAll('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 60');
  const notifications = await db.queryAll('SELECT * FROM notifications ORDER BY created_at DESC LIMIT 40');

  res.json({ users, events, disputes, settings, auditLogs, notifications });
});

router.patch('/users/:id', requireAuth, requireRole('admin'), async (req, res) => {
  const { status, role } = req.body || {};
  const db = getDb();
  const user = await db.queryOne('SELECT * FROM users WHERE id = $1', [req.params.id]);
  if (!user) return res.status(404).json({ error: 'Utilisateur introuvable.' });

  await db.execute(
    'UPDATE users SET status = COALESCE($1, status), role = COALESCE($2, role) WHERE id = $3',
    [status || null, role || null, req.params.id]
  );

  await logAudit(db, {
    actorId: req.user.id,
    actorEmail: req.user.email,
    action: 'ADMIN_USER_UPDATED',
    targetType: 'user',
    targetId: req.params.id,
    details: { status, role },
    ipAddress: req.ip,
  });

  const updated = await db.queryOne(
    'SELECT id, name, email, role, status FROM users WHERE id = $1',
    [req.params.id]
  );
  res.json({ user: updated });
});

router.delete('/users/:id', requireAuth, requireRole('admin'), async (req, res) => {
  const db = getDb();
  const user = await db.queryOne(
    'SELECT id, name, email, role, status FROM users WHERE id = $1',
    [req.params.id]
  );
  if (!user) return res.status(404).json({ error: 'Utilisateur introuvable.' });

  if (user.id === req.user.id) {
    return res.status(400).json({ error: 'Vous ne pouvez pas supprimer votre propre compte administrateur.' });
  }

  await withTransaction(db, async (tx) => {
    await tx.execute('DELETE FROM users WHERE id = $1', [user.id]);
    await logAudit(tx, {
      actorId: req.user.id,
      actorEmail: req.user.email,
      action: 'ADMIN_USER_DELETED',
      targetType: 'user',
      targetId: user.id,
      details: { name: user.name, email: user.email, role: user.role, previousStatus: user.status },
      ipAddress: req.ip,
    });
  });

  res.json({ deleted: true, id: user.id });
});

router.patch('/events/:id', requireAuth, requireRole('admin'), async (req, res) => {
  const { status } = req.body || {};
  if (!['draft', 'published', 'unpublished', 'cancelled'].includes(status)) {
    return res.status(400).json({ error: 'Statut invalide.' });
  }
  const db = getDb();
  const event = await db.queryOne('SELECT * FROM events WHERE id = $1', [req.params.id]);
  if (!event) return res.status(404).json({ error: 'Événement introuvable.' });

  await withTransaction(db, async (tx) => {
    await tx.execute(
      'UPDATE events SET status = $1, updated_at = NOW() WHERE id = $2',
      [status, req.params.id]
    );

    if (status === 'cancelled') {
      const attendees = await tx.queryAll(
        "SELECT DISTINCT attendee_email, attendee_name FROM tickets WHERE event_id = $1 AND status IN ('valid', 'reserved', 'pending')",
        [req.params.id]
      );

      await tx.execute(
        "UPDATE tickets SET status = 'cancelled' WHERE event_id = $1 AND status IN ('valid', 'reserved', 'pending')",
        [req.params.id]
      );
      await tx.execute(
        "UPDATE orders SET status = 'cancelled', updated_at = NOW() WHERE event_id = $1 AND status IN ('reserved', 'pending_approval', 'paid')",
        [req.params.id]
      );

      for (const att of attendees) {
        await sendNotification(tx, {
          eventId: req.params.id,
          recipientEmail: att.attendee_email,
          type: 'event_cancelled',
          subject: `Annulation : ${event.title}`,
          body: `Bonjour ${att.attendee_name}, l'événement "${event.title}" a été annulé par l'administration.`,
        });
      }
    }

    await logAudit(tx, {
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

router.delete('/events/:id', requireAuth, requireRole('admin'), async (req, res) => {
  const db = getDb();
  const event = await db.queryOne(
    'SELECT id, title, organizer_id, status FROM events WHERE id = $1',
    [req.params.id]
  );
  if (!event) return res.status(404).json({ error: 'Événement introuvable.' });

  await withTransaction(db, async (tx) => {
    await tx.execute('DELETE FROM events WHERE id = $1', [req.params.id]);
    await logAudit(tx, {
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

router.put('/settings', requireAuth, requireRole('admin'), async (req, res) => {
  const db = getDb();
  const entries = Object.entries(req.body || {});
  await withTransaction(db, async (tx) => {
    for (const [k, v] of entries) {
      await tx.execute(
        `
          INSERT INTO platform_settings (key, value) VALUES ($1, $2)
          ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
        `,
        [String(k), String(v)]
      );
    }
    await logAudit(tx, {
      actorId: req.user.id,
      actorEmail: req.user.email,
      action: 'ADMIN_SETTINGS_UPDATED',
      targetType: 'settings',
      details: req.body,
      ipAddress: req.ip,
    });
  });
  const rows = await db.queryAll('SELECT * FROM platform_settings');
  res.json({ settings: Object.fromEntries(rows.map((r) => [r.key, r.value])) });
});

router.patch('/disputes/:id', requireAuth, requireRole('admin'), async (req, res) => {
  const { status, resolutionNote = '' } = req.body || {};
  if (!['approved', 'rejected'].includes(status)) {
    return res.status(400).json({ error: 'Statut de résolution invalide.' });
  }
  const db = getDb();
  const dispute = await db.queryOne('SELECT * FROM disputes WHERE id = $1', [req.params.id]);
  if (!dispute) return res.status(404).json({ error: 'Litige introuvable.' });

  await withTransaction(db, async (tx) => {
    await tx.execute(
      `
        UPDATE disputes SET status = $1, resolution_note = $2, resolved_at = NOW() WHERE id = $3
      `,
      [status, resolutionNote, dispute.id]
    );

    if (status === 'approved') {
      await tx.execute("UPDATE orders SET status = 'refunded', updated_at = NOW() WHERE id = $1", [dispute.order_id]);
      await tx.execute("UPDATE tickets SET status = 'refunded' WHERE order_id = $1", [dispute.order_id]);
      await tx.execute("UPDATE payments SET status = 'refunded', updated_at = NOW() WHERE order_id = $1", [dispute.order_id]);
    }

    await logAudit(tx, {
      actorId: req.user.id,
      actorEmail: req.user.email,
      action: 'ADMIN_DISPUTE_RESOLVED',
      targetType: 'dispute',
      targetId: dispute.id,
      details: { status, resolutionNote },
      ipAddress: req.ip,
    });
  });

  const updated = await db.queryOne('SELECT * FROM disputes WHERE id = $1', [dispute.id]);
  res.json({ dispute: updated });
});

export default router;
