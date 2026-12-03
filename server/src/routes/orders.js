import express from 'express';
import { getDb, getSetting, withTransaction } from '../db/database.js';
import { config } from '../config.js';
import { generateId, generateQrToken, generateShareToken, generateTicketNumber } from '../utils/crypto.js';
import { getEventAccess, optionalAuth, requireAuth } from '../middleware/auth.js';
import { releaseExpiredReservations } from '../services/reservationService.js';
import { notifyWaitlistIfAvailable, sendNotification } from '../services/notificationService.js';
import { logAudit } from '../services/auditService.js';

const router = express.Router();

function issueOrderTickets(db, order, event) {
  const tickets = db.prepare('SELECT * FROM tickets WHERE order_id = ?').all(order.id);
  for (const t of tickets) {
    if (t.status === 'reserved') {
      const count = db.prepare('SELECT quantity_reserved FROM ticket_types WHERE id = ?').get(t.ticket_type_id);
      db.prepare(`
        UPDATE ticket_types
        SET quantity_reserved = MAX(0, quantity_reserved - 1),
            quantity_sold = quantity_sold + 1
        WHERE id = ?
      `).run(t.ticket_type_id);
      void count;
    }
  }
  const nextTicketStatus = event.require_manual_approval ? 'pending' : 'valid';
  db.prepare("UPDATE tickets SET status = ? WHERE order_id = ? AND status IN ('reserved', 'pending')").run(
    nextTicketStatus,
    order.id
  );

  if (nextTicketStatus === 'valid') {
    sendNotification(db, {
      eventId: event.id,
      userId: order.user_id,
      recipientEmail: order.buyer_email,
      type: 'ticket_issued',
      subject: `Vos billets pour ${event.title}`,
      body: `Commande ${order.order_number} confirmée (${tickets.length} billet(s)). Retrouvez vos QR codes dans votre espace participant.`,
    });

    for (const t of tickets) {
      if (t.is_gift || (t.attendee_email && t.attendee_email.toLowerCase() !== order.buyer_email.toLowerCase())) {
        const channel = ['sms', 'whatsapp', 'email'].includes(t.delivery_channel) ? t.delivery_channel : 'email';
        const recipient = t.attendee_email || t.attendee_phone || order.buyer_email;
        sendNotification(db, {
          eventId: event.id,
          userId: null,
          recipientEmail: recipient,
          channel,
          type: 'ticket_gifted',
          subject: `${order.buyer_name} vous a offert un billet pour ${event.title}`,
          body: `Bonjour ${t.attendee_name}, votre billet ${t.ticket_number} est prêt ! Accédez à votre QR code et PDF via votre lien sécurisé : /ticket/${t.share_token}`,
        });
      }
    }
  } else {
    sendNotification(db, {
      eventId: event.id,
      userId: order.user_id,
      recipientEmail: order.buyer_email,
      type: 'registration_pending',
      subject: `Inscription en attente de validation - ${event.title}`,
      body: `Votre demande (${order.order_number}) est enregistrée et en attente de validation par l'organisateur.`,
    });
  }
}

router.post('/reserve', optionalAuth, (req, res) => {
  const {
    eventId,
    items = [],
    buyerName,
    buyerEmail,
    buyerPhone = '',
    promoCode = '',
    paymentMethod = 'card',
    customAnswers = {},
  } = req.body || {};

  if (!eventId || !Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'Événement et au moins un ticket requis.' });
  }
  const finalName = buyerName || req.user?.name;
  const finalEmail = (buyerEmail || req.user?.email || '').trim().toLowerCase();
  if (!finalName || !finalEmail) {
    return res.status(400).json({ error: 'Nom et e-mail obligatoires pour l’inscription.' });
  }

  const db = getDb();
  releaseExpiredReservations(db, eventId);

  try {
    const result = withTransaction(db, () => {
      const event = db.prepare('SELECT * FROM events WHERE id = ?').get(eventId);
      if (!event || event.status !== 'published') {
        throw Object.assign(new Error('Événement introuvable ou non publié.'), { status: 404 });
      }
      if (event.registration_deadline && new Date(event.registration_deadline) < new Date()) {
        throw Object.assign(new Error('La date limite d’inscription est dépassée.'), { status: 400 });
      }
      if (event.visibility === 'invite_only') {
        const allowed = JSON.parse(event.allowed_emails_json || '[]').map((e) => e.toLowerCase());
        if (!allowed.includes(finalEmail)) {
          throw Object.assign(new Error('Cet événement est réservé aux personnes invitées.'), { status: 403 });
        }
      }

      // Vérifier la capacité globale actuelle de l'événement
      const currentTotals = db
        .prepare('SELECT COALESCE(SUM(quantity_sold + quantity_reserved), 0) AS used FROM ticket_types WHERE event_id = ?')
        .get(eventId);
      let requestedTotalQty = 0;
      const expandedAttendees = [];

      for (const item of items) {
        const tt = db.prepare('SELECT * FROM ticket_types WHERE id = ? AND event_id = ?').get(item.ticketTypeId, eventId);
        if (!tt) {
          throw Object.assign(new Error('Type de ticket invalide.'), { status: 400 });
        }
        const now = new Date();
        if (tt.sale_start_at && new Date(tt.sale_start_at) > now) {
          throw Object.assign(new Error(`Les ventes pour "${tt.name}" n’ont pas encore commencé.`), { status: 400 });
        }
        if (tt.sale_end_at && new Date(tt.sale_end_at) < now) {
          throw Object.assign(new Error(`Les ventes pour "${tt.name}" sont terminées.`), { status: 400 });
        }

        const attendeesList = Array.isArray(item.attendees) && item.attendees.length > 0
          ? item.attendees
          : Array.from({ length: Number(item.quantity || 1) }, () => ({
              name: finalName,
              email: finalEmail,
              phone: buyerPhone,
            }));

        const qty = attendeesList.length;
        if (qty <= 0) continue;

        const remainingType = tt.quantity_total - tt.quantity_sold - tt.quantity_reserved;
        if (qty > remainingType) {
          throw Object.assign(
            new Error(`Stock insuffisant pour "${tt.name}" (${remainingType} restant(s)).`),
            { status: 409, soldOut: true }
          );
        }

        requestedTotalQty += qty;
        for (const att of attendeesList) {
          const isGift = Boolean(att.isGift || att.isForOther);
          const attName = String(att.name || (isGift ? '' : finalName)).trim();
          if (!attName) {
            throw Object.assign(new Error('Le nom complet du bénéficiaire est obligatoire.'), { status: 400 });
          }
          const attEmail = isGift
            ? String(att.email || '').trim().toLowerCase()
            : String(att.email || finalEmail).trim().toLowerCase();
          const attPhone = isGift
            ? String(att.phone || '').trim()
            : String(att.phone || buyerPhone || '').trim();
          if (isGift && !attPhone && !attEmail) {
            throw Object.assign(new Error('Indiquez au moins un numéro de téléphone ou un e-mail pour le bénéficiaire.'), { status: 400 });
          }
          const deliveryChannel = ['whatsapp', 'sms', 'email'].includes(att.deliveryChannel)
            ? att.deliveryChannel
            : attPhone
              ? 'whatsapp'
              : 'email';

          expandedAttendees.push({
            ticketType: tt,
            attendeeName: attName,
            attendeeEmail: attEmail,
            attendeePhone: attPhone,
            isGift: isGift ? 1 : 0,
            deliveryChannel,
            customAnswers: att.customAnswers || customAnswers,
          });
        }
      }

      if (requestedTotalQty === 0) {
        throw Object.assign(new Error('Aucun ticket sélectionné.'), { status: 400 });
      }

      const remainingEvent = event.max_capacity - (currentTotals?.used || 0);
      if (requestedTotalQty > remainingEvent) {
        throw Object.assign(
          new Error(`Capacité maximale de l’événement atteinte (${remainingEvent} place(s) restante(s)).`),
          { status: 409, soldOut: true }
        );
      }

      // Réserver les quantités
      const countByType = new Map();
      let subtotalCents = 0;
      for (const entry of expandedAttendees) {
        countByType.set(entry.ticketType.id, (countByType.get(entry.ticketType.id) || 0) + 1);
        subtotalCents += entry.ticketType.price_cents;
      }
      for (const [ttId, qty] of countByType.entries()) {
        db.prepare('UPDATE ticket_types SET quantity_reserved = quantity_reserved + ? WHERE id = ?').run(qty, ttId);
      }

      // Appliquer le code promo si fourni
      let promoRow = null;
      let discountCents = 0;
      if (promoCode) {
        promoRow = db
          .prepare('SELECT * FROM promo_codes WHERE event_id = ? AND code = ? AND active = 1')
          .get(eventId, String(promoCode).trim().toUpperCase());
        if (!promoRow) {
          throw Object.assign(new Error('Code promo invalide ou inactif.'), { status: 400 });
        }
        if (promoRow.valid_until && new Date(promoRow.valid_until) < new Date()) {
          throw Object.assign(new Error('Ce code promo est expiré.'), { status: 400 });
        }
        if (promoRow.used_count >= promoRow.max_uses) {
          throw Object.assign(new Error('Ce code promo a atteint sa limite d’utilisations.'), { status: 400 });
        }
        if (promoRow.discount_type === 'percent') {
          discountCents = Math.round((subtotalCents * promoRow.discount_value) / 100);
        } else {
          discountCents = Math.min(subtotalCents, promoRow.discount_value);
        }
        db.prepare('UPDATE promo_codes SET used_count = used_count + 1 WHERE id = ?').run(promoRow.id);
      }

      const netCents = Math.max(0, subtotalCents - discountCents);
      const commissionPercent = Number(getSetting(db, 'commission_percent', '5'));
      const feeCents = netCents > 0 ? Math.round((netCents * commissionPercent) / 100) : 0;
      const totalCents = netCents;
      const currency = getSetting(db, 'currency', 'GNF');

      const orderId = generateId('ord');
      const orderNumber = `CMD-${generateId().slice(0, 8).toUpperCase()}`;
      const reservedUntil = new Date(Date.now() + config.reservationTtlMinutes * 60_000).toISOString();
      const isFree = totalCents === 0;

      db.prepare(`
        INSERT INTO orders (
          id, order_number, event_id, user_id, buyer_name, buyer_email, buyer_phone,
          is_guest, promo_code_id, discount_cents, subtotal_cents, fee_cents, tax_cents,
          total_cents, currency, status, payment_method, reserved_until, custom_answers_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'reserved', ?, ?, ?)
      `).run(
        orderId,
        orderNumber,
        eventId,
        req.user?.id || null,
        finalName,
        finalEmail,
        buyerPhone,
        req.user ? 0 : 1,
        promoRow?.id || null,
        discountCents,
        subtotalCents,
        feeCents,
        totalCents,
        currency,
        isFree ? 'free' : paymentMethod,
        reservedUntil,
        JSON.stringify(customAnswers)
      );

      for (const entry of expandedAttendees) {
        const ticketId = generateId('tkt');
        const qrToken = generateQrToken(ticketId, eventId);
        const shareToken = generateShareToken();
        db.prepare(`
          INSERT INTO tickets (
            id, ticket_number, order_id, event_id, ticket_type_id,
            attendee_name, attendee_email, attendee_phone, custom_answers_json, qr_token, share_token, is_gift, delivery_channel, status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'reserved')
        `).run(
          ticketId,
          generateTicketNumber(),
          orderId,
          eventId,
          entry.ticketType.id,
          entry.attendeeName,
          entry.attendeeEmail,
          entry.attendeePhone,
          JSON.stringify(entry.customAnswers || {}),
          qrToken,
          shareToken,
          entry.isGift,
          entry.deliveryChannel
        );
      }

      // Si commande gratuite, confirmation directe
      if (isFree) {
        const finalStatus = event.require_manual_approval ? 'pending_approval' : 'paid';
        db.prepare("UPDATE orders SET status = ?, reserved_until = NULL, updated_at = datetime('now') WHERE id = ?").run(
          finalStatus,
          orderId
        );
        const orderRow = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
        issueOrderTickets(db, orderRow, event);
      }

      const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
      const tickets = db.prepare('SELECT * FROM tickets WHERE order_id = ?').all(orderId);
      return { order, tickets };
    });

    res.status(201).json(result);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message, soldOut: Boolean(err.soldOut) });
  }
});

router.post('/:id/pay', optionalAuth, (req, res) => {
  const { method = 'card', simulateFailure = false } = req.body || {};
  const db = getDb();
  releaseExpiredReservations(db);

  try {
    const result = withTransaction(db, () => {
      const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
      if (!order) throw Object.assign(new Error('Commande introuvable.'), { status: 404 });
      if (order.status === 'paid') {
        const tickets = db.prepare('SELECT * FROM tickets WHERE order_id = ?').all(order.id);
        const payment = db.prepare('SELECT * FROM payments WHERE order_id = ?').get(order.id);
        return { order, tickets, payment };
      }
      if (order.status !== 'reserved') {
        throw Object.assign(new Error(`Impossible de payer une commande au statut "${order.status}".`), { status: 400 });
      }
      if (order.reserved_until && new Date(order.reserved_until) < new Date()) {
        throw Object.assign(new Error('La réservation temporaire a expiré.'), { status: 410 });
      }

      const event = db.prepare('SELECT * FROM events WHERE id = ?').get(order.event_id);
      const payId = generateId('pay');
      const reference = `TX-${generateId().slice(0, 10).toUpperCase()}`;

      if (simulateFailure) {
        db.prepare(`
          INSERT INTO payments (id, order_id, provider, reference, method, amount_cents, currency, status)
          VALUES (?, ?, 'evt-pay-sim', ?, ?, ?, ?, 'failed')
        `).run(payId, order.id, reference, method, order.total_cents, order.currency);
        throw Object.assign(new Error('Le paiement a échoué auprès du prestataire.'), { status: 402 });
      }

      const receiptNumber = `REC-${new Date().getFullYear()}-${generateId().slice(0, 6).toUpperCase()}`;
      db.prepare(`
        INSERT INTO payments (id, order_id, provider, reference, method, amount_cents, currency, status, receipt_number)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'paid', ?)
      `).run(
        payId,
        order.id,
        method === 'onsite' ? 'onsite-manual' : 'evt-pay-sim',
        reference,
        method,
        order.total_cents,
        order.currency,
        receiptNumber
      );

      const nextStatus = event.require_manual_approval ? 'pending_approval' : 'paid';
      db.prepare(`
        UPDATE orders SET status = ?, payment_method = ?, reserved_until = NULL, updated_at = datetime('now')
        WHERE id = ?
      `).run(nextStatus, method, order.id);

      const updatedOrder = db.prepare('SELECT * FROM orders WHERE id = ?').get(order.id);
      issueOrderTickets(db, updatedOrder, event);

      logAudit(db, {
        actorId: req.user?.id || null,
        actorEmail: req.user?.email || order.buyer_email,
        action: 'ORDER_PAID',
        targetType: 'order',
        targetId: order.id,
        details: { method, amount_cents: order.total_cents, receiptNumber },
        ipAddress: req.ip,
      });

      const tickets = db.prepare('SELECT * FROM tickets WHERE order_id = ?').all(order.id);
      const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(payId);
      return { order: updatedOrder, tickets, payment };
    });

    res.json(result);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

router.post('/:id/approve', requireAuth, (req, res) => {
  const db = getDb();
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
  if (!order) return res.status(404).json({ error: 'Commande introuvable.' });

  const access = getEventAccess(db, order.event_id, req.user);
  if (!access.isCoOrganizer) return res.status(403).json({ error: 'Accès refusé.' });

  withTransaction(db, () => {
    const event = db.prepare('SELECT * FROM events WHERE id = ?').get(order.event_id);
    db.prepare("UPDATE orders SET status = 'paid', updated_at = datetime('now') WHERE id = ?").run(order.id);
    db.prepare("UPDATE tickets SET status = 'valid' WHERE order_id = ? AND status = 'pending'").run(order.id);
    sendNotification(db, {
      eventId: event.id,
      userId: order.user_id,
      recipientEmail: order.buyer_email,
      type: 'registration_approved',
      subject: `Inscription validée - ${event.title}`,
      body: `Votre inscription (${order.order_number}) a été approuvée. Vos tickets QR sont maintenant actifs.`,
    });
  });

  res.json({ order: db.prepare('SELECT * FROM orders WHERE id = ?').get(order.id) });
});

router.post('/:id/cancel', optionalAuth, (req, res) => {
  const db = getDb();
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
  if (!order) return res.status(404).json({ error: 'Commande introuvable.' });

  const access = req.user ? getEventAccess(db, order.event_id, req.user) : {};
  const emailMatch = req.body?.email && req.body.email.trim().toLowerCase() === order.buyer_email.toLowerCase();
  const isOwner = req.user && (req.user.id === order.user_id || req.user.email.toLowerCase() === order.buyer_email.toLowerCase());
  if (!access.isCoOrganizer && !isOwner && !emailMatch) {
    return res.status(403).json({ error: 'Accès refusé.' });
  }

  if (['cancelled', 'refunded', 'expired'].includes(order.status)) {
    return res.status(400).json({ error: 'Commande déjà annulée ou expirée.' });
  }

  withTransaction(db, () => {
    const tickets = db.prepare('SELECT * FROM tickets WHERE order_id = ?').all(order.id);
    for (const t of tickets) {
      if (t.status === 'reserved') {
        db.prepare('UPDATE ticket_types SET quantity_reserved = MAX(0, quantity_reserved - 1) WHERE id = ?').run(t.ticket_type_id);
      } else if (['valid', 'pending', 'used'].includes(t.status)) {
        db.prepare('UPDATE ticket_types SET quantity_sold = MAX(0, quantity_sold - 1) WHERE id = ?').run(t.ticket_type_id);
      }
    }

    const refunded = order.total_cents > 0 && order.status === 'paid';
    const nextOrderStatus = refunded ? 'refunded' : 'cancelled';
    const nextTicketStatus = refunded ? 'refunded' : 'cancelled';

    db.prepare("UPDATE tickets SET status = ? WHERE order_id = ?").run(nextTicketStatus, order.id);
    db.prepare("UPDATE orders SET status = ?, updated_at = datetime('now') WHERE id = ?").run(nextOrderStatus, order.id);
    if (refunded) {
      db.prepare("UPDATE payments SET status = 'refunded', updated_at = datetime('now') WHERE order_id = ?").run(order.id);
    }

    notifyWaitlistIfAvailable(db, order.event_id);

    sendNotification(db, {
      eventId: order.event_id,
      userId: order.user_id,
      recipientEmail: order.buyer_email,
      type: 'order_cancelled',
      subject: `Annulation de commande ${order.order_number}`,
      body: refunded
        ? `Votre commande ${order.order_number} a été annulée et remboursée.`
        : `Votre commande ${order.order_number} a bien été annulée.`,
    });

    logAudit(db, {
      actorId: req.user?.id || null,
      actorEmail: req.user?.email || order.buyer_email,
      action: 'ORDER_CANCELLED',
      targetType: 'order',
      targetId: order.id,
      details: { refunded },
      ipAddress: req.ip,
    });
  });

  res.json({ order: db.prepare('SELECT * FROM orders WHERE id = ?').get(order.id) });
});

router.get('/mine', requireAuth, (req, res) => {
  const db = getDb();
  const orders = db
    .prepare(`
      SELECT o.*, e.title AS event_title, e.start_at AS event_start_at, e.location_name,
        p.receipt_number, p.reference AS payment_reference, p.status AS payment_status
      FROM orders o
      JOIN events e ON e.id = o.event_id
      LEFT JOIN payments p ON p.order_id = o.id
      WHERE o.user_id = ? OR LOWER(o.buyer_email) = ?
      ORDER BY o.created_at DESC
    `)
    .all(req.user.id, req.user.email.toLowerCase());
  res.json({ orders });
});

router.get('/:id', optionalAuth, (req, res) => {
  const db = getDb();
  const order = db
    .prepare(`
      SELECT o.*, e.title AS event_title, e.start_at AS event_start_at, e.location_name, e.address,
        p.receipt_number, p.reference AS payment_reference, p.status AS payment_status
      FROM orders o
      JOIN events e ON e.id = o.event_id
      LEFT JOIN payments p ON p.order_id = o.id
      WHERE o.id = ?
    `)
    .get(req.params.id);
  if (!order) return res.status(404).json({ error: 'Commande introuvable.' });

  const tickets = db
    .prepare(`
      SELECT t.*, tt.name AS ticket_type_name, tt.tier AS ticket_tier,
        tt.description AS ticket_description, tt.perks_json AS ticket_perks_json, tt.price_cents
      FROM tickets t
      JOIN ticket_types tt ON tt.id = t.ticket_type_id
      WHERE t.order_id = ?
    `)
    .all(order.id)
    .map((row) => {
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
    });
  res.json({ order, tickets });
});

router.post('/waitlist', optionalAuth, (req, res) => {
  const { eventId, ticketTypeId = null, name, email, phone = '', quantity = 1 } = req.body || {};
  if (!eventId || !(name || req.user?.name) || !(email || req.user?.email)) {
    return res.status(400).json({ error: 'Événement, nom et e-mail requis.' });
  }
  const db = getDb();
  const id = generateId('wl');
  db.prepare(`
    INSERT INTO waitlist (id, event_id, ticket_type_id, name, email, phone, quantity, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'waiting')
  `).run(
    id,
    eventId,
    ticketTypeId,
    (name || req.user.name).trim(),
    (email || req.user.email).trim().toLowerCase(),
    phone,
    Number(quantity)
  );
  res.status(201).json({ entry: db.prepare('SELECT * FROM waitlist WHERE id = ?').get(id) });
});

export default router;
