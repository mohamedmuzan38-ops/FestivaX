import express from 'express';
import { getDb, withTransaction } from '../db/database.js';
import { generateId } from '../utils/crypto.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { logAudit } from '../services/auditService.js';
import { sendNotification } from '../services/notificationService.js';
import { parseOnsiteMethods } from '../services/paymentProviderService.js';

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

router.get('/payments', requireAuth, requireRole('admin'), async (req, res) => {
  const {
    channel = 'all',
    method = 'all',
    eventId = 'all',
    status = 'all',
    dateFrom = '',
    dateTo = '',
    q = '',
  } = req.query;

  const db = getDb();

  const payConditions = [];
  const payParams = [];
  const ordConditions = [];
  const ordParams = [];

  const addPayCond = (sql, ...vals) => {
    const startIdx = payParams.length + 1;
    const mapped = sql.replace(/\$(\d+)/g, (_, n) => `$${startIdx + Number(n) - 1}`);
    payParams.push(...vals);
    payConditions.push(mapped);
  };

  const addOrdCond = (sql, ...vals) => {
    const startIdx = ordParams.length + 1;
    const mapped = sql.replace(/\$(\d+)/g, (_, n) => `$${startIdx + Number(n) - 1}`);
    ordParams.push(...vals);
    ordConditions.push(mapped);
  };

  if (channel === 'online_mobile_money' || channel === 'mobile_money') {
    addPayCond("(COALESCE(p.channel, CASE WHEN p.method = 'onsite' OR p.agent_id IS NOT NULL THEN 'onsite' ELSE 'online_mobile_money' END) = 'online_mobile_money')");
    addOrdCond("(COALESCE(o.payment_channel, CASE WHEN o.payment_method = 'onsite' THEN 'onsite' ELSE 'online_mobile_money' END) = 'online_mobile_money')");
  } else if (channel === 'onsite') {
    addPayCond("(COALESCE(p.channel, CASE WHEN p.method = 'onsite' OR p.agent_id IS NOT NULL THEN 'onsite' ELSE 'online_mobile_money' END) = 'onsite')");
    addOrdCond("(COALESCE(o.payment_channel, CASE WHEN o.payment_method = 'onsite' THEN 'onsite' ELSE 'online_mobile_money' END) = 'onsite')");
  }

  if (method && method !== 'all') {
    addPayCond('(LOWER(p.method) = $1 OR LOWER(COALESCE(p.operator, \'\')) = $1)', method.trim().toLowerCase());
    addOrdCond('(LOWER(o.payment_method) = $1 OR LOWER(COALESCE(o.payment_operator, \'\')) = $1)', method.trim().toLowerCase());
  }

  if (eventId && eventId !== 'all') {
    addPayCond('o.event_id = $1', eventId);
    addOrdCond('o.event_id = $1', eventId);
  }

  if (status && status !== 'all') {
    addPayCond('p.status = $1', status);
    addOrdCond('o.status = $1', status);
  }

  if (dateFrom) {
    addPayCond('COALESCE(p.paid_at, p.created_at) >= $1::date', dateFrom);
    addOrdCond('COALESCE(o.paid_at, o.created_at) >= $1::date', dateFrom);
  }

  if (dateTo) {
    addPayCond("COALESCE(p.paid_at, p.created_at) < ($1::date + INTERVAL '1 day')", dateTo);
    addOrdCond("COALESCE(o.paid_at, o.created_at) < ($1::date + INTERVAL '1 day')", dateTo);
  }

  if (q && q.trim()) {
    const pattern = `%${q.trim()}%`;
    addPayCond(
      '(o.order_number ILIKE $1 OR o.buyer_name ILIKE $1 OR o.buyer_email ILIKE $1 OR p.reference ILIKE $1 OR COALESCE(p.external_reference, \'\') ILIKE $1 OR COALESCE(p.receipt_number, \'\') ILIKE $1 OR COALESCE(p.agent_name, u.name, \'\') ILIKE $1)',
      pattern
    );
    addOrdCond(
      '(o.order_number ILIKE $1 OR o.buyer_name ILIKE $1 OR o.buyer_email ILIKE $1 OR COALESCE(o.payment_reference, p.reference, \'\') ILIKE $1 OR COALESCE(p.receipt_number, \'\') ILIKE $1 OR COALESCE(p.agent_name, u.name, \'\') ILIKE $1)',
      pattern
    );
  }

  const payWhere = payConditions.length ? `WHERE ${payConditions.join(' AND ')}` : '';
  const ordWhere = ordConditions.length ? `WHERE ${ordConditions.join(' AND ')}` : '';

  const payments = await db.queryAll(
    `
      SELECT p.*, o.order_number, o.event_id, o.buyer_name, o.buyer_email, o.buyer_phone, o.status AS order_status,
        e.title AS event_title,
        COALESCE(NULLIF(p.agent_name, ''), u.name) AS resolved_agent_name,
        u.email AS agent_email
      FROM payments p
      JOIN orders o ON o.id = p.order_id
      JOIN events e ON e.id = o.event_id
      LEFT JOIN users u ON u.id = p.agent_id
      ${payWhere}
      ORDER BY COALESCE(p.paid_at, p.created_at) DESC
      LIMIT 300
    `,
    payParams
  );

  const orders = await db.queryAll(
    `
      SELECT o.*, e.title AS event_title,
        p.id AS payment_id,
        p.status AS payment_status,
        COALESCE(o.payment_reference, p.reference) AS effective_reference,
        p.external_reference,
        p.receipt_number,
        p.method AS payment_detail_method,
        p.agent_id,
        COALESCE(NULLIF(p.agent_name, ''), u.name) AS agent_name,
        u.email AS agent_email,
        (SELECT COUNT(*)::int FROM tickets t WHERE t.order_id = o.id) AS tickets_count
      FROM orders o
      JOIN events e ON e.id = o.event_id
      LEFT JOIN LATERAL (
        SELECT p1.*
        FROM payments p1
        WHERE p1.order_id = o.id
        ORDER BY (CASE WHEN p1.status = 'paid' THEN 0 ELSE 1 END), p1.created_at DESC
        LIMIT 1
      ) p ON TRUE
      LEFT JOIN users u ON u.id = p.agent_id
      ${ordWhere}
      ORDER BY o.created_at DESC
      LIMIT 300
    `,
    ordParams
  );

  let totalRevenueCents = 0;
  let mobileMoneyRevenueCents = 0;
  let onsiteRevenueCents = 0;
  let refundedRevenueCents = 0;
  let mobileMoneyCount = 0;
  let onsiteCount = 0;
  let failedCount = 0;

  const agentMap = new Map();
  for (const p of payments) {
    const resolvedChannel =
      p.channel || (p.method === 'onsite' || p.agent_id ? 'onsite' : 'online_mobile_money');
    if (p.status === 'paid') {
      totalRevenueCents += Number(p.amount_cents || 0);
      if (resolvedChannel === 'onsite') {
        onsiteRevenueCents += Number(p.amount_cents || 0);
        onsiteCount += 1;
        const agentKey = p.agent_id || p.resolved_agent_name || 'agent_inconnu';
        const prev = agentMap.get(agentKey) || {
          agent_id: p.agent_id || null,
          agent_name: p.resolved_agent_name || 'Agent billetterie',
          agent_email: p.agent_email || '',
          transactions_count: 0,
          total_collected_cents: 0,
        };
        prev.transactions_count += 1;
        prev.total_collected_cents += Number(p.amount_cents || 0);
        agentMap.set(agentKey, prev);
      } else {
        mobileMoneyRevenueCents += Number(p.amount_cents || 0);
        mobileMoneyCount += 1;
      }
    } else if (p.status === 'refunded') {
      refundedRevenueCents += Number(p.amount_cents || 0);
    } else if (p.status === 'failed') {
      failedCount += 1;
    }
  }

  let paidOrdersCount = 0;
  let pendingPaymentOrdersCount = 0;
  let processingOrdersCount = 0;
  let totalTicketsSold = 0;
  const eventMap = new Map();

  for (const o of orders) {
    const ch =
      o.payment_channel || (o.payment_method === 'onsite' || o.agent_id ? 'onsite' : 'online_mobile_money');
    const ev = eventMap.get(o.event_id) || {
      event_id: o.event_id,
      event_title: o.event_title,
      orders_count: 0,
      paid_orders_count: 0,
      pending_payment_count: 0,
      tickets_sold: 0,
      total_revenue_cents: 0,
      mobile_money_revenue_cents: 0,
      onsite_revenue_cents: 0,
    };
    ev.orders_count += 1;
    if (o.status === 'paid') {
      paidOrdersCount += 1;
      ev.paid_orders_count += 1;
      ev.tickets_sold += Number(o.tickets_count || 0);
      totalTicketsSold += Number(o.tickets_count || 0);
      ev.total_revenue_cents += Number(o.total_cents || 0);
      if (ch === 'onsite') ev.onsite_revenue_cents += Number(o.total_cents || 0);
      else ev.mobile_money_revenue_cents += Number(o.total_cents || 0);
    } else if (o.status === 'pending_payment' || o.status === 'reserved') {
      pendingPaymentOrdersCount += 1;
      ev.pending_payment_count += 1;
    } else if (o.status === 'payment_processing') {
      processingOrdersCount += 1;
      ev.pending_payment_count += 1;
    }
    eventMap.set(o.event_id, ev);
  }

  res.json({
    payments,
    orders,
    summary: {
      totalRevenueCents,
      mobileMoneyRevenueCents,
      onsiteRevenueCents,
      refundedRevenueCents,
      mobileMoneyCount,
      onsiteCount,
      failedCount,
      paidOrdersCount,
      pendingPaymentOrdersCount,
      processingOrdersCount,
      totalTicketsSold,
    },
    byEvent: [...eventMap.values()].sort((a, b) => b.total_revenue_cents - a.total_revenue_cents),
    byAgent: [...agentMap.values()].sort((a, b) => b.total_collected_cents - a.total_collected_cents),
  });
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
        "UPDATE orders SET status = 'cancelled', updated_at = NOW() WHERE event_id = $1 AND status IN ('reserved', 'pending_payment', 'payment_processing', 'pending_approval', 'paid')",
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
  const body = { ...(req.body || {}) };
  if (Object.prototype.hasOwnProperty.call(body, 'onsite_payment_methods')) {
    const normalizedMethods = parseOnsiteMethods(
      Array.isArray(body.onsite_payment_methods)
        ? body.onsite_payment_methods.join(', ')
        : body.onsite_payment_methods
    );
    body.onsite_payment_methods = normalizedMethods.join(', ');
  }
  const entries = Object.entries(body);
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
      details: body,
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
