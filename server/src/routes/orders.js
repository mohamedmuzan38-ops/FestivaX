import express from 'express';
import { getDb, getSetting, withTransaction } from '../db/database.js';
import { config } from '../config.js';
import { generateId, generateQrToken, generateShareToken, generateTicketNumber } from '../utils/crypto.js';
import { getEventAccess, optionalAuth, requireAuth } from '../middleware/auth.js';
import { releaseExpiredReservations } from '../services/reservationService.js';
import { notifyWaitlistIfAvailable, sendNotification } from '../services/notificationService.js';
import { dispatchOrderDeliveries, resolvePublicOrigin } from '../services/deliveryService.js';
import { logAudit } from '../services/auditService.js';
import { validateGuineaPhone } from '../utils/phone.js';
import { ATTENDEE_IS_REGISTERED_SQL, parseTicketRow } from '../utils/ticketHelpers.js';

const router = express.Router();

async function issueOrderTickets(db, order, event) {
  const tickets = await db.queryAll('SELECT * FROM tickets WHERE order_id = $1', [order.id]);
  for (const t of tickets) {
    if (t.status === 'reserved') {
      await db.execute(
        `
          UPDATE ticket_types
          SET quantity_reserved = GREATEST(0, quantity_reserved - 1),
              quantity_sold = quantity_sold + 1
          WHERE id = $1
        `,
        [t.ticket_type_id]
      );
    }
  }
  const nextTicketStatus = event.require_manual_approval ? 'pending' : 'valid';
  await db.execute(
    "UPDATE tickets SET status = $1 WHERE order_id = $2 AND status IN ('reserved', 'pending')",
    [nextTicketStatus, order.id]
  );

  if (nextTicketStatus === 'valid') {
    await sendNotification(db, {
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
        await sendNotification(db, {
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
    await sendNotification(db, {
      eventId: event.id,
      userId: order.user_id,
      recipientEmail: order.buyer_email,
      type: 'registration_pending',
      subject: `Inscription en attente de validation - ${event.title}`,
      body: `Votre demande (${order.order_number}) est enregistrée et en attente de validation par l'organisateur.`,
    });
  }
}

router.post('/reserve', optionalAuth, async (req, res) => {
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

  const buyerPhoneCheck = validateGuineaPhone(buyerPhone, {
    required: false,
    existingPhone: req.user?.phone || '',
  });
  if (!buyerPhoneCheck.valid) {
    return res.status(400).json({ error: buyerPhoneCheck.error });
  }
  const normalizedBuyerPhone = buyerPhoneCheck.normalized;

  const db = getDb();
  await releaseExpiredReservations(db, eventId);

  try {
    const result = await withTransaction(db, async (tx) => {
      const event = await tx.queryOne('SELECT * FROM events WHERE id = $1', [eventId]);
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

      const currentTotals = await tx.queryOne(
        'SELECT COALESCE(SUM(quantity_sold + quantity_reserved), 0)::int AS used FROM ticket_types WHERE event_id = $1',
        [eventId]
      );
      let requestedTotalQty = 0;
      const expandedAttendees = [];

      for (const item of items) {
        const tt = await tx.queryOne(
          'SELECT * FROM ticket_types WHERE id = $1 AND event_id = $2',
          [item.ticketTypeId, eventId]
        );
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
              phone: normalizedBuyerPhone,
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
          const rawAttPhone = isGift
            ? String(att.phone || '').trim()
            : String(att.phone || normalizedBuyerPhone || '').trim();
          const attPhoneCheck = validateGuineaPhone(rawAttPhone, {
            required: false,
            existingPhone: req.user?.phone || '',
          });
          if (!attPhoneCheck.valid) {
            throw Object.assign(new Error(attPhoneCheck.error), { status: 400 });
          }
          const attPhone = attPhoneCheck.normalized;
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

      const countByType = new Map();
      let subtotalCents = 0;
      for (const entry of expandedAttendees) {
        countByType.set(entry.ticketType.id, (countByType.get(entry.ticketType.id) || 0) + 1);
        subtotalCents += entry.ticketType.price_cents;
      }
      for (const [ttId, qty] of countByType.entries()) {
        await tx.execute(
          'UPDATE ticket_types SET quantity_reserved = quantity_reserved + $1 WHERE id = $2',
          [qty, ttId]
        );
      }

      let promoRow = null;
      let discountCents = 0;
      if (promoCode) {
        promoRow = await tx.queryOne(
          'SELECT * FROM promo_codes WHERE event_id = $1 AND code = $2 AND active = 1',
          [eventId, String(promoCode).trim().toUpperCase()]
        );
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
        await tx.execute('UPDATE promo_codes SET used_count = used_count + 1 WHERE id = $1', [promoRow.id]);
      }

      const netCents = Math.max(0, subtotalCents - discountCents);
      const commissionPercent = Number(await getSetting(tx, 'commission_percent', '5'));
      const feeCents = netCents > 0 ? Math.round((netCents * commissionPercent) / 100) : 0;
      const totalCents = netCents;
      const currency = await getSetting(tx, 'currency', 'GNF');

      const orderId = generateId('ord');
      const orderNumber = `CMD-${generateId().slice(0, 8).toUpperCase()}`;
      const reservedUntil = new Date(Date.now() + config.reservationTtlMinutes * 60_000).toISOString();
      const isFree = totalCents === 0;

      await tx.execute(
        `
          INSERT INTO orders (
            id, order_number, event_id, user_id, buyer_name, buyer_email, buyer_phone,
            is_guest, promo_code_id, discount_cents, subtotal_cents, fee_cents, tax_cents,
            total_cents, currency, status, payment_method, reserved_until, custom_answers_json
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 0, $13, $14, 'reserved', $15, $16, $17)
        `,
        [
          orderId,
          orderNumber,
          eventId,
          req.user?.id || null,
          finalName,
          finalEmail,
          normalizedBuyerPhone,
          req.user ? 0 : 1,
          promoRow?.id || null,
          discountCents,
          subtotalCents,
          feeCents,
          totalCents,
          currency,
          isFree ? 'free' : paymentMethod,
          reservedUntil,
          JSON.stringify(customAnswers),
        ]
      );

      for (const entry of expandedAttendees) {
        const ticketId = generateId('tkt');
        const qrToken = generateQrToken(ticketId, eventId);
        const shareToken = generateShareToken();
        await tx.execute(
          `
            INSERT INTO tickets (
              id, ticket_number, order_id, event_id, ticket_type_id,
              attendee_name, attendee_email, attendee_phone, custom_answers_json, qr_token, share_token, is_gift, delivery_channel, status
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'reserved')
          `,
          [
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
            entry.deliveryChannel,
          ]
        );
      }

      if (isFree) {
        const finalStatus = event.require_manual_approval ? 'pending_approval' : 'paid';
        await tx.execute(
          'UPDATE orders SET status = $1, reserved_until = NULL, updated_at = NOW() WHERE id = $2',
          [finalStatus, orderId]
        );
        const orderRow = await tx.queryOne('SELECT * FROM orders WHERE id = $1', [orderId]);
        await issueOrderTickets(tx, orderRow, event);
      }

      const order = await tx.queryOne('SELECT * FROM orders WHERE id = $1', [orderId]);
      const tickets = await tx.queryAll('SELECT * FROM tickets WHERE order_id = $1', [orderId]);
      return { order, tickets };
    });

    let deliveries = [];
    if (result.order?.status === 'paid') {
      deliveries = await dispatchOrderDeliveries(db, result.order.id, resolvePublicOrigin(req));
    }

    res.status(201).json({ ...result, deliveries });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message, soldOut: Boolean(err.soldOut) });
  }
});

router.post('/:id/pay', optionalAuth, async (req, res) => {
  const { method = 'card', simulateFailure = false } = req.body || {};
  const db = getDb();
  await releaseExpiredReservations(db);

  try {
    const result = await withTransaction(db, async (tx) => {
      const order = await tx.queryOne('SELECT * FROM orders WHERE id = $1', [req.params.id]);
      if (!order) throw Object.assign(new Error('Commande introuvable.'), { status: 404 });
      if (order.status === 'paid') {
        const tickets = await tx.queryAll('SELECT * FROM tickets WHERE order_id = $1', [order.id]);
        const payment = await tx.queryOne('SELECT * FROM payments WHERE order_id = $1', [order.id]);
        return { order, tickets, payment, alreadyPaid: true };
      }
      if (order.status !== 'reserved') {
        throw Object.assign(new Error(`Impossible de payer une commande au statut "${order.status}".`), { status: 400 });
      }
      if (order.reserved_until && new Date(order.reserved_until) < new Date()) {
        throw Object.assign(new Error('La réservation temporaire a expiré.'), { status: 410 });
      }

      const event = await tx.queryOne('SELECT * FROM events WHERE id = $1', [order.event_id]);
      const payId = generateId('pay');
      const reference = `TX-${generateId().slice(0, 10).toUpperCase()}`;

      if (simulateFailure) {
        await tx.execute(
          `
            INSERT INTO payments (id, order_id, provider, reference, method, amount_cents, currency, status)
            VALUES ($1, $2, 'evt-pay-sim', $3, $4, $5, $6, 'failed')
          `,
          [payId, order.id, reference, method, order.total_cents, order.currency]
        );
        throw Object.assign(new Error('Le paiement a échoué auprès du prestataire.'), { status: 402 });
      }

      const receiptNumber = `REC-${new Date().getFullYear()}-${generateId().slice(0, 6).toUpperCase()}`;
      await tx.execute(
        `
          INSERT INTO payments (id, order_id, provider, reference, method, amount_cents, currency, status, receipt_number)
          VALUES ($1, $2, $3, $4, $5, $6, $7, 'paid', $8)
        `,
        [
          payId,
          order.id,
          method === 'onsite' ? 'onsite-manual' : 'evt-pay-sim',
          reference,
          method,
          order.total_cents,
          order.currency,
          receiptNumber,
        ]
      );

      const nextStatus = event.require_manual_approval ? 'pending_approval' : 'paid';
      await tx.execute(
        `
          UPDATE orders SET status = $1, payment_method = $2, reserved_until = NULL, updated_at = NOW()
          WHERE id = $3
        `,
        [nextStatus, method, order.id]
      );

      const updatedOrder = await tx.queryOne('SELECT * FROM orders WHERE id = $1', [order.id]);
      await issueOrderTickets(tx, updatedOrder, event);

      await logAudit(tx, {
        actorId: req.user?.id || null,
        actorEmail: req.user?.email || order.buyer_email,
        action: 'ORDER_PAID',
        targetType: 'order',
        targetId: order.id,
        details: { method, amount_cents: order.total_cents, receiptNumber },
        ipAddress: req.ip,
      });

      const tickets = await tx.queryAll('SELECT * FROM tickets WHERE order_id = $1', [order.id]);
      const payment = await tx.queryOne('SELECT * FROM payments WHERE id = $1', [payId]);
      return { order: updatedOrder, tickets, payment, alreadyPaid: false };
    });

    let deliveries = [];
    if (!result.alreadyPaid && result.order?.status === 'paid') {
      deliveries = await dispatchOrderDeliveries(db, result.order.id, resolvePublicOrigin(req));
    }

    const { alreadyPaid, ...payload } = result;
    res.json({ ...payload, deliveries });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

router.post('/:id/approve', requireAuth, async (req, res) => {
  const db = getDb();
  const order = await db.queryOne('SELECT * FROM orders WHERE id = $1', [req.params.id]);
  if (!order) return res.status(404).json({ error: 'Commande introuvable.' });

  const access = await getEventAccess(db, order.event_id, req.user);
  if (!access.isCoOrganizer) return res.status(403).json({ error: 'Accès refusé.' });

  await withTransaction(db, async (tx) => {
    const event = await tx.queryOne('SELECT * FROM events WHERE id = $1', [order.event_id]);
    await tx.execute("UPDATE orders SET status = 'paid', updated_at = NOW() WHERE id = $1", [order.id]);
    await tx.execute("UPDATE tickets SET status = 'valid' WHERE order_id = $1 AND status = 'pending'", [order.id]);
    await sendNotification(tx, {
      eventId: event.id,
      userId: order.user_id,
      recipientEmail: order.buyer_email,
      type: 'registration_approved',
      subject: `Inscription validée - ${event.title}`,
      body: `Votre inscription (${order.order_number}) a été approuvée. Vos tickets QR sont maintenant actifs.`,
    });
  });

  const updated = await db.queryOne('SELECT * FROM orders WHERE id = $1', [order.id]);
  let deliveries = [];
  if (updated?.status === 'paid') {
    deliveries = await dispatchOrderDeliveries(db, updated.id, resolvePublicOrigin(req));
  }
  res.json({ order: updated, deliveries });
});

router.post('/:id/cancel', optionalAuth, async (req, res) => {
  const db = getDb();
  const order = await db.queryOne('SELECT * FROM orders WHERE id = $1', [req.params.id]);
  if (!order) return res.status(404).json({ error: 'Commande introuvable.' });

  const access = req.user ? await getEventAccess(db, order.event_id, req.user) : {};
  const emailMatch = req.body?.email && req.body.email.trim().toLowerCase() === order.buyer_email.toLowerCase();
  const isOwner = req.user && (req.user.id === order.user_id || req.user.email.toLowerCase() === order.buyer_email.toLowerCase());
  if (!access.isCoOrganizer && !isOwner && !emailMatch) {
    return res.status(403).json({ error: 'Accès refusé.' });
  }

  if (['cancelled', 'refunded', 'expired'].includes(order.status)) {
    return res.status(400).json({ error: 'Commande déjà annulée ou expirée.' });
  }

  await withTransaction(db, async (tx) => {
    const tickets = await tx.queryAll('SELECT * FROM tickets WHERE order_id = $1', [order.id]);
    for (const t of tickets) {
      if (t.status === 'reserved') {
        await tx.execute(
          'UPDATE ticket_types SET quantity_reserved = GREATEST(0, quantity_reserved - 1) WHERE id = $1',
          [t.ticket_type_id]
        );
      } else if (['valid', 'pending', 'used'].includes(t.status)) {
        await tx.execute(
          'UPDATE ticket_types SET quantity_sold = GREATEST(0, quantity_sold - 1) WHERE id = $1',
          [t.ticket_type_id]
        );
      }
    }

    const refunded = order.total_cents > 0 && order.status === 'paid';
    const nextOrderStatus = refunded ? 'refunded' : 'cancelled';
    const nextTicketStatus = refunded ? 'refunded' : 'cancelled';

    await tx.execute('UPDATE tickets SET status = $1 WHERE order_id = $2', [nextTicketStatus, order.id]);
    await tx.execute('UPDATE orders SET status = $1, updated_at = NOW() WHERE id = $2', [nextOrderStatus, order.id]);
    if (refunded) {
      await tx.execute("UPDATE payments SET status = 'refunded', updated_at = NOW() WHERE order_id = $1", [order.id]);
    }

    await notifyWaitlistIfAvailable(tx, order.event_id);

    await sendNotification(tx, {
      eventId: order.event_id,
      userId: order.user_id,
      recipientEmail: order.buyer_email,
      type: 'order_cancelled',
      subject: `Annulation de commande ${order.order_number}`,
      body: refunded
        ? `Votre commande ${order.order_number} a été annulée et remboursée.`
        : `Votre commande ${order.order_number} a bien été annulée.`,
    });

    await logAudit(tx, {
      actorId: req.user?.id || null,
      actorEmail: req.user?.email || order.buyer_email,
      action: 'ORDER_CANCELLED',
      targetType: 'order',
      targetId: order.id,
      details: { refunded },
      ipAddress: req.ip,
    });
  });

  const updated = await db.queryOne('SELECT * FROM orders WHERE id = $1', [order.id]);
  res.json({ order: updated });
});

router.get('/mine', requireAuth, async (req, res) => {
  const db = getDb();
  const orders = await db.queryAll(
    `
      SELECT o.*, e.title AS event_title, e.start_at AS event_start_at, e.location_name,
        p.receipt_number, p.reference AS payment_reference, p.status AS payment_status
      FROM orders o
      JOIN events e ON e.id = o.event_id
      LEFT JOIN payments p ON p.order_id = o.id
      WHERE o.user_id = $1 OR LOWER(o.buyer_email) = $2
      ORDER BY o.created_at DESC
    `,
    [req.user.id, req.user.email.toLowerCase()]
  );
  res.json({ orders });
});

router.get('/:id', optionalAuth, async (req, res) => {
  const db = getDb();
  const order = await db.queryOne(
    `
      SELECT o.*, e.title AS event_title, e.start_at AS event_start_at, e.location_name, e.address,
        p.receipt_number, p.reference AS payment_reference, p.status AS payment_status
      FROM orders o
      JOIN events e ON e.id = o.event_id
      LEFT JOIN payments p ON p.order_id = o.id
      WHERE o.id = $1
    `,
    [req.params.id]
  );
  if (!order) return res.status(404).json({ error: 'Commande introuvable.' });

  const rawTickets = await db.queryAll(
    `
      SELECT t.*, tt.name AS ticket_type_name, tt.tier AS ticket_tier,
        tt.description AS ticket_description, tt.perks_json AS ticket_perks_json, tt.price_cents,
        ${ATTENDEE_IS_REGISTERED_SQL}
      FROM tickets t
      JOIN ticket_types tt ON tt.id = t.ticket_type_id
      WHERE t.order_id = $1
    `,
    [order.id]
  );
  const tickets = rawTickets.map(parseTicketRow);
  res.json({ order, tickets });
});

router.post('/waitlist', optionalAuth, async (req, res) => {
  const { eventId, ticketTypeId = null, name, email, phone = '', quantity = 1 } = req.body || {};
  if (!eventId || !(name || req.user?.name) || !(email || req.user?.email)) {
    return res.status(400).json({ error: 'Événement, nom et e-mail requis.' });
  }
  const phoneCheck = validateGuineaPhone(phone, {
    required: false,
    existingPhone: req.user?.phone || '',
  });
  if (!phoneCheck.valid) {
    return res.status(400).json({ error: phoneCheck.error });
  }
  const db = getDb();
  const id = generateId('wl');
  await db.execute(
    `
      INSERT INTO waitlist (id, event_id, ticket_type_id, name, email, phone, quantity, status)
      VALUES ($1, $2, $3, $4, $5, $6, $7, 'waiting')
    `,
    [
      id,
      eventId,
      ticketTypeId,
      (name || req.user.name).trim(),
      (email || req.user.email).trim().toLowerCase(),
      phoneCheck.normalized,
      Number(quantity),
    ]
  );
  const entry = await db.queryOne('SELECT * FROM waitlist WHERE id = $1', [id]);
  res.status(201).json({ entry });
});

export default router;
