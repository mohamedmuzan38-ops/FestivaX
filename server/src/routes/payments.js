import express from 'express';
import { getDb, withTransaction } from '../db/database.js';
import { generateId } from '../utils/crypto.js';
import { getEventAccess, optionalAuth, requireAuth, requireRole } from '../middleware/auth.js';
import { resolveHttpError } from '../middleware/errorHandler.js';
import { validateGuineaPhone } from '../utils/phone.js';
import {
  confirmOrderTicketsAndAttribute,
  releaseOrderInventory,
} from '../utils/orderLifecycle.js';
import {
  getConfiguredPaymentOptions,
  initiateProviderPayment,
  verifyProviderTransaction,
  verifyWebhookSignature,
} from '../services/paymentProviderService.js';
import { dispatchOrderDeliveries, resolvePublicOrigin } from '../services/deliveryService.js';
import { sendNotification } from '../services/notificationService.js';
import { logAudit } from '../services/auditService.js';

const router = express.Router();

function isAuthorizedOrderViewer(order, user) {
  if (!user) return Boolean(order.is_guest && !order.user_id);
  return (
    user.id === order.user_id ||
    user.email.toLowerCase() === String(order.buyer_email || '').toLowerCase()
  );
}

async function applyVerifiedPaymentConfirmation(
  db,
  {
    orderId,
    paymentId = null,
    externalReference,
    paidAmountCents,
    paidCurrency,
    verifiedVia,
    rawPayload = {},
    actorEmail = 'system:payment-verify',
  }
) {
  return withTransaction(db, async (tx) => {
    const order = await tx.queryOne('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [orderId]);
    if (!order) throw Object.assign(new Error('Commande introuvable.'), { status: 404 });

    if (order.status === 'paid') {
      const existingPay = await tx.queryOne('SELECT * FROM payments WHERE order_id = $1', [order.id]);
      return { order, payment: existingPay, alreadyProcessed: true };
    }

    if (!['reserved', 'payment_processing', 'pending_payment'].includes(order.status)) {
      throw Object.assign(
        new Error(`Impossible de confirmer une commande au statut "${order.status}".`),
        { status: 409 }
      );
    }

    if (Number(paidAmountCents) !== Number(order.total_cents)) {
      await logAudit(tx, {
        actorEmail,
        action: 'PAYMENT_AMOUNT_MISMATCH',
        targetType: 'order',
        targetId: order.id,
        details: { expected: order.total_cents, received: paidAmountCents, externalReference },
      });
      throw Object.assign(
        new Error(
          `Montant vérifié incohérent (${paidAmountCents} au lieu de ${order.total_cents} ${order.currency}).`
        ),
        { status: 400 }
      );
    }

    if (paidCurrency && String(paidCurrency).toUpperCase() !== String(order.currency).toUpperCase()) {
      throw Object.assign(
        new Error(`Devise incohérente (${paidCurrency} au lieu de ${order.currency}).`),
        { status: 400 }
      );
    }

    const extRefClean = String(externalReference || '').trim();
    if (!extRefClean) {
      throw Object.assign(new Error('Référence de transaction externe manquante.'), { status: 400 });
    }

    const duplicateRef = await tx.queryOne(
      'SELECT id, order_id FROM payments WHERE external_reference = $1 AND order_id <> $2',
      [extRefClean, order.id]
    );
    if (duplicateRef) {
      throw Object.assign(new Error('Cette référence de transaction a déjà été utilisée.'), { status: 409 });
    }

    const paymentRow = paymentId
      ? await tx.queryOne('SELECT * FROM payments WHERE id = $1 FOR UPDATE', [paymentId])
      : await tx.queryOne('SELECT * FROM payments WHERE order_id = $1 ORDER BY created_at DESC LIMIT 1 FOR UPDATE', [
          order.id,
        ]);

    if (paymentRow && paymentRow.status === 'paid') {
      return { order, payment: paymentRow, alreadyProcessed: true };
    }

    const receiptNumber = `REC-${new Date().getFullYear()}-${generateId().slice(0, 6).toUpperCase()}`;
    let finalPayId = paymentRow?.id;
    if (paymentRow) {
      await tx.execute(
        `
          UPDATE payments
          SET status = 'paid',
              method = 'mobile_money',
              channel = 'online_mobile_money',
              operator = COALESCE(NULLIF($6, ''), operator),
              external_reference = $1,
              verified_via = $2,
              raw_payload_json = $3,
              receipt_number = $4,
              paid_at = NOW(),
              updated_at = NOW()
          WHERE id = $5
        `,
        [extRefClean, verifiedVia, JSON.stringify(rawPayload), receiptNumber, paymentRow.id, order.payment_operator || '']
      );
    } else {
      finalPayId = generateId('pay');
      await tx.execute(
        `
          INSERT INTO payments (
            id, order_id, provider, reference, external_reference, method, channel, operator,
            verified_via, raw_payload_json, amount_cents, currency, status, receipt_number, paid_at
          ) VALUES ($1, $2, 'mobile_money', $3, $4, 'mobile_money', 'online_mobile_money', $5, $6, $7, $8, $9, 'paid', $10, NOW())
        `,
        [
          finalPayId,
          order.id,
          `TX-${generateId().slice(0, 10).toUpperCase()}`,
          extRefClean,
          order.payment_operator || 'mobile_money',
          verifiedVia,
          JSON.stringify(rawPayload),
          order.total_cents,
          order.currency,
          receiptNumber,
        ]
      );
    }

    await tx.execute(
      `
        UPDATE orders
        SET status = 'paid',
            payment_method = 'mobile_money',
            payment_channel = 'online_mobile_money',
            payment_reference = $1,
            reserved_until = NULL,
            paid_at = NOW(),
            updated_at = NOW()
        WHERE id = $2
      `,
      [extRefClean, order.id]
    );

    const event = await tx.queryOne('SELECT * FROM events WHERE id = $1', [order.event_id]);
    const updatedOrder = await tx.queryOne('SELECT * FROM orders WHERE id = $1', [order.id]);
    await confirmOrderTicketsAndAttribute(tx, updatedOrder, event, {
      actorEmail,
      releaseReservedStock: true,
    });

    await logAudit(tx, {
      actorEmail,
      action: 'PAYMENT_CONFIRMED_ONLINE',
      targetType: 'order',
      targetId: order.id,
      details: { verifiedVia, externalReference: extRefClean, amount_cents: order.total_cents, receiptNumber },
    });

    const payment = await tx.queryOne('SELECT * FROM payments WHERE id = $1', [finalPayId]);
    return { order: updatedOrder, payment, alreadyProcessed: false };
  });
}

router.get('/config', async (_req, res) => {
  try {
    const db = getDb();
    const options = await getConfiguredPaymentOptions(db);
    res.json(options);
  } catch (err) {
    const { status, message } = resolveHttpError(err);
    res.status(status).json({ error: message });
  }
});

/**
 * Sélection du mode « Paiement sur place » par le client :
 * Crée / met à jour la commande en statut 'pending_payment', billets restent 'pending' sans QR actif.
 */
router.post('/onsite/select', optionalAuth, async (req, res) => {
  const { orderId } = req.body || {};
  if (!orderId) return res.status(400).json({ error: 'orderId requis.' });

  const db = getDb();
  try {
    const result = await withTransaction(db, async (tx) => {
      const order = await tx.queryOne('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [orderId]);
      if (!order) throw Object.assign(new Error('Commande introuvable.'), { status: 404 });

      if (!isAuthorizedOrderViewer(order, req.user)) {
        throw Object.assign(new Error('Accès refusé à cette commande.'), { status: req.user ? 403 : 401 });
      }
      if (order.status === 'paid') {
        throw Object.assign(new Error('Cette commande est déjà payée.'), { status: 409 });
      }
      if (['cancelled', 'refunded', 'expired', 'failed'].includes(order.status)) {
        throw Object.assign(new Error(`Commande non payable (statut : ${order.status}).`), { status: 400 });
      }
      if (order.status === 'reserved' && order.reserved_until && new Date(order.reserved_until) < new Date()) {
        throw Object.assign(new Error('La réservation temporaire a expiré.'), { status: 410 });
      }

      await tx.execute(
        `
          UPDATE orders
          SET status = 'pending_payment',
              payment_method = 'onsite',
              payment_channel = 'onsite',
              payment_operator = 'onsite_pending',
              reserved_until = NULL,
              updated_at = NOW()
          WHERE id = $1
        `,
        [order.id]
      );

      await tx.execute(
        "UPDATE tickets SET status = 'pending' WHERE order_id = $1 AND status = 'reserved'",
        [order.id]
      );

      const existingPay = await tx.queryOne(
        "SELECT * FROM payments WHERE order_id = $1 AND channel = 'onsite' AND status = 'pending'",
        [order.id]
      );
      if (!existingPay) {
        await tx.execute(
          `
            INSERT INTO payments (
              id, order_id, provider, reference, method, channel, operator, amount_cents, currency, status
            ) VALUES ($1, $2, 'onsite-agent', $3, 'onsite', 'onsite', 'onsite_pending', $4, $5, 'pending')
          `,
          [generateId('pay'), order.id, `SP-${order.order_number}`, order.total_cents, order.currency]
        );
      }

      const event = await tx.queryOne('SELECT id, title FROM events WHERE id = $1', [order.event_id]);
      await sendNotification(tx, {
        eventId: order.event_id,
        userId: order.user_id,
        recipientEmail: order.buyer_email,
        type: 'onsite_payment_pending',
        subject: `Réservation sur place enregistrée (${order.order_number}) - ${event?.title || ''}`,
        body: `Votre réservation ${order.order_number} est en attente de paiement sur place (${order.total_cents} ${order.currency}). Présentez cette référence à un agent de billetterie pour activer vos QR codes.`,
      });

      await logAudit(tx, {
        actorId: req.user?.id || null,
        actorEmail: req.user?.email || order.buyer_email,
        action: 'ONSITE_PAYMENT_REQUESTED',
        targetType: 'order',
        targetId: order.id,
        details: { orderNumber: order.order_number, amount_cents: order.total_cents },
        ipAddress: req.ip,
      });

      const updatedOrder = await tx.queryOne('SELECT * FROM orders WHERE id = $1', [order.id]);
      return { order: updatedOrder };
    });

    res.json(result);
  } catch (err) {
    const { status, message } = resolveHttpError(err);
    res.status(status).json({ error: message });
  }
});

/**
 * Initiation d'un paiement Mobile Money en ligne auprès d'un fournisseur réellement configuré.
 */
router.post('/mobile-money/initiate', optionalAuth, async (req, res) => {
  const { orderId, operator, payerPhone } = req.body || {};
  if (!orderId || !operator) {
    return res.status(400).json({ error: 'orderId et opérateur Mobile Money requis.' });
  }

  const phoneCheck = validateGuineaPhone(payerPhone, {
    required: true,
    requiredMessage: 'Saisissez un numéro guinéen valide (9 chiffres commençant par 6) pour Mobile Money.',
  });
  if (!phoneCheck.valid) {
    return res.status(400).json({ error: phoneCheck.error });
  }

  const db = getDb();
  try {
    const paymentOptions = await getConfiguredPaymentOptions(db);
    const chosenOp = paymentOptions.onlineProviders.find((p) => p.id === operator);
    if (!chosenOp) {
      return res.status(400).json({ error: 'Opérateur Mobile Money inconnu.' });
    }
    if (!chosenOp.enabled) {
      return res.status(503).json({
        error: `Le paiement en ligne ${chosenOp.label} n’est pas encore connecté sur le serveur (${chosenOp.reason}). Utilisez le paiement sur place ou configurez les clés API.`,
      });
    }

    const prep = await withTransaction(db, async (tx) => {
      const order = await tx.queryOne('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [orderId]);
      if (!order) throw Object.assign(new Error('Commande introuvable.'), { status: 404 });
      if (!isAuthorizedOrderViewer(order, req.user)) {
        throw Object.assign(new Error('Accès refusé à cette commande.'), { status: req.user ? 403 : 401 });
      }
      if (order.status === 'paid') {
        throw Object.assign(new Error('Cette commande est déjà payée.'), { status: 409 });
      }
      if (['cancelled', 'refunded', 'expired', 'failed'].includes(order.status)) {
        throw Object.assign(new Error(`Commande non payable (statut : ${order.status}).`), { status: 400 });
      }
      if (order.status === 'reserved' && order.reserved_until && new Date(order.reserved_until) < new Date()) {
        throw Object.assign(new Error('La réservation temporaire a expiré.'), { status: 410 });
      }

      const previousStatus = order.status;
      const previousReservedUntil = order.reserved_until;
      const reference = `TX-${generateId().slice(0, 10).toUpperCase()}`;
      const payId = generateId('pay');

      await tx.execute(
        `
          UPDATE orders
          SET status = 'payment_processing',
              payment_method = 'mobile_money',
              payment_channel = 'online_mobile_money',
              payment_operator = $1,
              payer_phone = $2,
              payment_reference = $3,
              reserved_until = NULL,
              updated_at = NOW()
          WHERE id = $4
        `,
        [operator, phoneCheck.normalized, reference, order.id]
      );
      await tx.execute(
        "UPDATE tickets SET status = 'pending' WHERE order_id = $1 AND status = 'reserved'",
        [order.id]
      );

      await tx.execute(
        `
          INSERT INTO payments (
            id, order_id, provider, reference, method, channel, operator, payer_phone,
            amount_cents, currency, status
          ) VALUES ($1, $2, $3, $4, 'mobile_money', 'online_mobile_money', $3, $5, $6, $7, 'processing')
        `,
        [payId, order.id, operator, reference, phoneCheck.normalized, order.total_cents, order.currency]
      );

      await logAudit(tx, {
        actorId: req.user?.id || null,
        actorEmail: req.user?.email || order.buyer_email,
        action: 'MOBILE_MONEY_INITIATED',
        targetType: 'order',
        targetId: order.id,
        details: { operator, reference, payerPhone: phoneCheck.normalized, amount_cents: order.total_cents },
        ipAddress: req.ip,
      });

      return { order, payId, reference, previousStatus, previousReservedUntil };
    });

    const origin = resolvePublicOrigin(req);
    const providerResult = await initiateProviderPayment({
      provider: operator,
      order: prep.order,
      payerPhone: phoneCheck.normalized,
      reference: prep.reference,
      callbackUrl: `${origin}/api/payments/webhook/${operator}`,
      returnUrl: `${origin}/checkout/${prep.order.id}`,
    });

    if (!providerResult.ok) {
      await withTransaction(db, async (tx) => {
        await tx.execute("UPDATE payments SET status = 'failed', updated_at = NOW() WHERE id = $1", [prep.payId]);
        if (['reserved', 'pending_payment'].includes(prep.previousStatus)) {
          await tx.execute(
            'UPDATE orders SET status = $1, reserved_until = $2, updated_at = NOW() WHERE id = $3',
            [prep.previousStatus, prep.previousReservedUntil, prep.order.id]
          );
          if (prep.previousStatus === 'reserved') {
            await tx.execute("UPDATE tickets SET status = 'reserved' WHERE order_id = $1 AND status = 'pending'", [
              prep.order.id,
            ]);
          }
        }
      });
      return res.status(providerResult.notConfigured ? 503 : 502).json({ error: providerResult.error });
    }

    if (providerResult.externalReference) {
      await db.execute(
        'UPDATE payments SET external_reference = $1, raw_payload_json = $2, updated_at = NOW() WHERE id = $3',
        [providerResult.externalReference, JSON.stringify(providerResult.raw || {}), prep.payId]
      );
    }

    const updatedOrder = await db.queryOne('SELECT * FROM orders WHERE id = $1', [prep.order.id]);
    res.json({
      order: updatedOrder,
      reference: prep.reference,
      externalReference: providerResult.externalReference,
      paymentUrl: providerResult.paymentUrl,
      ussdInstruction: providerResult.ussdInstruction,
    });
  } catch (err) {
    const { status, message } = resolveHttpError(err);
    res.status(status).json({ error: message });
  }
});

/**
 * Webhook sécurisé HMAC-SHA256 pour confirmation officielle par le fournisseur Mobile Money.
 */
router.post('/webhook/:provider', async (req, res) => {
  const provider = String(req.params.provider || '').trim().toLowerCase();
  const signature = req.headers['x-webhook-signature'] || req.headers['x-signature'];
  const rawPayload = req.rawBody || JSON.stringify(req.body || {});
  const db = getDb();

  if (!verifyWebhookSignature(rawPayload, signature)) {
    await logAudit(db, {
      actorEmail: `webhook:${provider}`,
      action: 'PAYMENT_WEBHOOK_INVALID_SIGNATURE',
      targetType: 'payment',
      details: { provider },
      ipAddress: req.ip,
    }).catch(() => {});
    return res.status(401).json({ error: 'Signature webhook invalide ou manquante.' });
  }

  const { reference, externalReference, status, amount, amount_cents, currency } = req.body || {};
  const cleanStatus = String(status || '').toUpperCase();
  const paidAmount = Number(amount ?? amount_cents ?? 0);

  if (!reference || !externalReference) {
    return res.status(400).json({ error: 'reference et externalReference requis dans le webhook.' });
  }

  try {
    const payment = await db.queryOne(
      'SELECT * FROM payments WHERE reference = $1 OR external_reference = $2',
      [String(reference).trim(), String(externalReference).trim()]
    );
    if (!payment) {
      return res.status(404).json({ error: 'Transaction introuvable.' });
    }

    if (['FAILED', 'CANCELLED', 'EXPIRED', 'REJECTED'].includes(cleanStatus)) {
      await withTransaction(db, async (tx) => {
        const order = await tx.queryOne('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [payment.order_id]);
        if (!order || order.status === 'paid') return;
        await tx.execute(
          "UPDATE payments SET status = 'failed', external_reference = $1, raw_payload_json = $2, updated_at = NOW() WHERE id = $3",
          [String(externalReference).trim(), JSON.stringify(req.body || {}), payment.id]
        );
        await releaseOrderInventory(tx, order, { nextOrderStatus: 'failed', nextTicketStatus: 'cancelled' });
        await sendNotification(tx, {
          eventId: order.event_id,
          userId: order.user_id,
          recipientEmail: order.buyer_email,
          type: 'payment_failed',
          subject: `Paiement échoué - Commande ${order.order_number}`,
          body: `Votre paiement Mobile Money pour la commande ${order.order_number} a échoué.`,
        });
        await logAudit(tx, {
          actorEmail: `webhook:${provider}`,
          action: 'PAYMENT_FAILED_WEBHOOK',
          targetType: 'order',
          targetId: order.id,
          details: { provider, reference, externalReference, cleanStatus },
          ipAddress: req.ip,
        });
      });
      return res.json({ received: true, status: 'failed' });
    }

    if (!['SUCCESS', 'SUCCESSFUL', 'PAID', 'COMPLETED'].includes(cleanStatus)) {
      return res.json({ received: true, status: 'ignored' });
    }

    const result = await applyVerifiedPaymentConfirmation(db, {
      orderId: payment.order_id,
      paymentId: payment.id,
      externalReference: String(externalReference).trim(),
      paidAmountCents: paidAmount,
      paidCurrency: currency,
      verifiedVia: 'webhook_hmac',
      rawPayload: req.body || {},
      actorEmail: `webhook:${provider}`,
    });

    if (!result.alreadyProcessed && result.order?.status === 'paid') {
      await dispatchOrderDeliveries(db, result.order.id, resolvePublicOrigin(req));
    }

    res.json({ received: true, alreadyProcessed: result.alreadyProcessed, orderStatus: result.order.status });
  } catch (err) {
    const { status: errStatus, message } = resolveHttpError(err);
    res.status(errStatus).json({ error: message });
  }
});

/**
 * Vérification active auprès de l'API officielle du fournisseur Mobile Money.
 */
router.post('/mobile-money/:orderId/verify', optionalAuth, async (req, res) => {
  const db = getDb();
  try {
    const order = await db.queryOne('SELECT * FROM orders WHERE id = $1', [req.params.orderId]);
    if (!order) return res.status(404).json({ error: 'Commande introuvable.' });
    if (!isAuthorizedOrderViewer(order, req.user)) {
      return res.status(req.user ? 403 : 401).json({ error: 'Accès refusé.' });
    }
    if (order.status === 'paid') {
      return res.json({ order, verified: true, alreadyPaid: true });
    }

    const payment = await db.queryOne(
      "SELECT * FROM payments WHERE order_id = $1 AND channel IN ('online_mobile_money', 'online') ORDER BY created_at DESC LIMIT 1",
      [order.id]
    );
    if (!payment) {
      return res.status(400).json({ error: 'Aucun paiement Mobile Money initié pour cette commande.' });
    }

    const providerStatus = await verifyProviderTransaction({
      provider: payment.operator || order.payment_operator,
      reference: payment.reference,
      externalReference: payment.external_reference,
    });
    if (!providerStatus.ok) {
      return res.status(providerStatus.notConfigured ? 503 : 502).json({ error: providerStatus.error });
    }

    if (providerStatus.status === 'paid') {
      const confirmed = await applyVerifiedPaymentConfirmation(db, {
        orderId: order.id,
        paymentId: payment.id,
        externalReference: providerStatus.externalReference,
        paidAmountCents: providerStatus.paidAmountCents,
        paidCurrency: providerStatus.currency,
        verifiedVia: 'provider_api',
        rawPayload: providerStatus.raw || {},
        actorEmail: `verify:${payment.operator || 'mobile_money'}`,
      });
      if (!confirmed.alreadyProcessed && confirmed.order?.status === 'paid') {
        await dispatchOrderDeliveries(db, confirmed.order.id, resolvePublicOrigin(req));
      }
      return res.json({ order: confirmed.order, verified: true });
    }

    if (providerStatus.status === 'failed') {
      await withTransaction(db, async (tx) => {
        const lockedOrder = await tx.queryOne('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [order.id]);
        if (lockedOrder && lockedOrder.status !== 'paid' && lockedOrder.status !== 'failed') {
          await tx.execute("UPDATE payments SET status = 'failed', updated_at = NOW() WHERE id = $1", [
            payment.id,
          ]);
          await releaseOrderInventory(tx, lockedOrder, {
            nextOrderStatus: 'failed',
            nextTicketStatus: 'cancelled',
          });
        }
      });
      const latest = await db.queryOne('SELECT * FROM orders WHERE id = $1', [order.id]);
      return res.json({ order: latest, verified: false, failed: true });
    }

    res.json({ order, verified: false, status: 'pending' });
  } catch (err) {
    const { status, message } = resolveHttpError(err);
    res.status(status).json({ error: message });
  }
});

/**
 * ESPACE AGENT DE BILLETTERIE : Réservations en attente de paiement sur place
 */
router.get('/onsite/pending', requireAuth, requireRole('scanner', 'organizer', 'admin'), async (req, res) => {
  const db = getDb();
  const q = String(req.query.q || '').trim().toLowerCase();
  const eventId = String(req.query.eventId || '').trim();

  let accessClause = '';
  const params = [];
  if (req.user.role !== 'admin') {
    params.push(req.user.id);
    accessClause = `
      AND (
        e.organizer_id = $${params.length}
        OR EXISTS (
          SELECT 1 FROM organization_members om
          WHERE om.organization_id = e.organization_id AND om.user_id = $${params.length}
        )
      )
    `;
  }

  let filterClause = '';
  if (eventId) {
    params.push(eventId);
    filterClause += ` AND o.event_id = $${params.length}`;
  }
  if (q) {
    params.push(`%${q}%`);
    filterClause += ` AND (LOWER(o.order_number) LIKE $${params.length} OR LOWER(o.buyer_name) LIKE $${params.length} OR LOWER(o.buyer_email) LIKE $${params.length} OR LOWER(COALESCE(o.buyer_phone, '')) LIKE $${params.length})`;
  }

  const orders = await db.queryAll(
    `
      SELECT o.*, e.title AS event_title, e.start_at AS event_start_at, e.location_name
      FROM orders o
      JOIN events e ON e.id = o.event_id
      WHERE o.status IN ('pending_payment', 'reserved')
        AND (o.payment_method = 'onsite' OR o.payment_channel = 'onsite' OR o.status = 'pending_payment')
        ${accessClause}
        ${filterClause}
      ORDER BY o.created_at DESC
      LIMIT 100
    `,
    params
  );

  if (orders.length === 0) {
    return res.json({ orders: [] });
  }

  const orderIds = orders.map((o) => o.id);
  const ticketRows = await db.queryAll(
    `
      SELECT t.id, t.order_id, t.attendee_name, t.status, t.is_gift,
        tt.id AS ticket_type_id, tt.name AS ticket_type_name, tt.tier AS ticket_tier, tt.price_cents
      FROM tickets t
      JOIN ticket_types tt ON tt.id = t.ticket_type_id
      WHERE t.order_id = ANY($1::text[])
      ORDER BY t.created_at ASC
    `,
    [orderIds]
  );

  const byOrder = new Map();
  for (const row of ticketRows) {
    const arr = byOrder.get(row.order_id) || [];
    arr.push(row);
    byOrder.set(row.order_id, arr);
  }

  const enriched = orders.map((o) => {
    const rows = byOrder.get(o.id) || [];
    const groupedMap = new Map();
    for (const r of rows) {
      const existing = groupedMap.get(r.ticket_type_id) || {
        ticket_type_name: r.ticket_type_name,
        ticket_tier: r.ticket_tier || 'standard',
        quantity: 0,
        unit_price_cents: r.price_cents,
      };
      existing.quantity += 1;
      groupedMap.set(r.ticket_type_id, existing);
    }
    return {
      ...o,
      tickets_count: rows.length,
      items_summary: Array.from(groupedMap.values()),
      beneficiaries: rows.map((r) => ({
        id: r.id,
        attendee_name: r.attendee_name,
        ticket_type_name: r.ticket_type_name,
        status: r.status,
      })),
    };
  });

  res.json({ orders: enriched });
});

router.get('/onsite/history', requireAuth, requireRole('scanner', 'organizer', 'admin'), async (req, res) => {
  const db = getDb();
  const params = [];
  let filter = "WHERE p.channel = 'onsite' AND p.status = 'paid'";
  if (req.user.role !== 'admin') {
    params.push(req.user.id);
    filter += ` AND (p.agent_id = $${params.length} OR e.organizer_id = $${params.length})`;
  }
  const payments = await db.queryAll(
    `
      SELECT p.*, o.order_number, o.buyer_name, o.buyer_email, e.title AS event_title
      FROM payments p
      JOIN orders o ON o.id = p.order_id
      JOIN events e ON e.id = o.event_id
      ${filter}
      ORDER BY p.paid_at DESC NULLS LAST, p.created_at DESC
      LIMIT 50
    `,
    params
  );
  res.json({ payments });
});

router.post('/onsite/:orderId/confirm', requireAuth, requireRole('scanner', 'organizer', 'admin'), async (req, res) => {
  const { onsiteMethod, transactionReference = '', note = '' } = req.body || {};
  const db = getDb();

  try {
    const paymentOptions = await getConfiguredPaymentOptions(db);
    const chosenMethod = String(onsiteMethod || '').trim();
    const methodMatch = paymentOptions.onsiteMethods.find(
      (m) => m.toLowerCase() === chosenMethod.toLowerCase()
    );
    if (!chosenMethod || !methodMatch) {
      return res.status(400).json({
        error: `Moyen de paiement sur place invalide. Choisissez parmi : ${paymentOptions.onsiteMethods.join(', ')}.`,
      });
    }

    const result = await withTransaction(db, async (tx) => {
      const order = await tx.queryOne('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [req.params.orderId]);
      if (!order) throw Object.assign(new Error('Réservation introuvable.'), { status: 404 });

      const access = await getEventAccess(tx, order.event_id, req.user);
      if (!access.isScanner) {
        throw Object.assign(
          new Error('Vous n’êtes pas habilité à encaisser pour cet événement.'),
          { status: 403 }
        );
      }

      if (order.status === 'paid') {
        throw Object.assign(new Error('Cette commande a déjà été encaissée et payée.'), { status: 409 });
      }
      if (!['pending_payment', 'reserved', 'payment_processing'].includes(order.status)) {
        throw Object.assign(
          new Error(`Impossible d’encaisser une commande au statut "${order.status}".`),
          { status: 400 }
        );
      }

      const cleanRef = String(transactionReference || '').trim();
      if (cleanRef) {
        const dup = await tx.queryOne(
          'SELECT id FROM payments WHERE external_reference = $1 AND order_id <> $2',
          [cleanRef, order.id]
        );
        if (dup) {
          throw Object.assign(
            new Error('Cette référence de transaction est déjà associée à un autre paiement.'),
            { status: 409 }
          );
        }
      }

      const receiptNumber = `REC-${new Date().getFullYear()}-${generateId().slice(0, 6).toUpperCase()}`;
      const payRef = cleanRef || `CAISSE-${order.order_number}`;
      const existingPay = await tx.queryOne(
        "SELECT * FROM payments WHERE order_id = $1 AND channel = 'onsite' ORDER BY created_at DESC LIMIT 1 FOR UPDATE",
        [order.id]
      );

      let payId = existingPay?.id;
      if (existingPay) {
        await tx.execute(
          `
            UPDATE payments
            SET status = 'paid',
                provider = 'onsite-agent',
                method = 'onsite',
                channel = 'onsite',
                operator = $1,
                external_reference = $2,
                agent_id = $3,
                agent_name = $4,
                verified_via = 'agent_onsite',
                raw_payload_json = $5,
                receipt_number = $6,
                paid_at = NOW(),
                updated_at = NOW()
            WHERE id = $7
          `,
          [
            methodMatch,
            cleanRef,
            req.user.id,
            req.user.name,
            JSON.stringify({ note: String(note || '').trim() }),
            receiptNumber,
            existingPay.id,
          ]
        );
      } else {
        payId = generateId('pay');
        await tx.execute(
          `
            INSERT INTO payments (
              id, order_id, provider, reference, external_reference, method, channel, operator,
              agent_id, agent_name, verified_via, raw_payload_json, amount_cents, currency, status, receipt_number, paid_at
            ) VALUES ($1, $2, 'onsite-agent', $3, $4, 'onsite', 'onsite', $5, $6, $7, 'agent_onsite', $8, $9, $10, 'paid', $11, NOW())
          `,
          [
            payId,
            order.id,
            `CAISSE-${generateId().slice(0, 8).toUpperCase()}`,
            cleanRef,
            methodMatch,
            req.user.id,
            req.user.name,
            JSON.stringify({ note: String(note || '').trim() }),
            order.total_cents,
            order.currency,
            receiptNumber,
          ]
        );
      }

      await tx.execute(
        `
          UPDATE orders
          SET status = 'paid',
              payment_method = 'onsite',
              payment_channel = 'onsite',
              payment_operator = $1,
              payment_reference = $2,
              reserved_until = NULL,
              paid_at = NOW(),
              updated_at = NOW()
          WHERE id = $3
        `,
        [methodMatch, payRef, order.id]
      );

      const event = await tx.queryOne('SELECT * FROM events WHERE id = $1', [order.event_id]);
      const updatedOrder = await tx.queryOne('SELECT * FROM orders WHERE id = $1', [order.id]);
      await confirmOrderTicketsAndAttribute(tx, updatedOrder, event, {
        actorId: req.user.id,
        actorEmail: req.user.email,
        releaseReservedStock: true,
      });

      await logAudit(tx, {
        actorId: req.user.id,
        actorEmail: req.user.email,
        action: 'ONSITE_PAYMENT_CONFIRMED',
        targetType: 'order',
        targetId: order.id,
        details: {
          orderNumber: order.order_number,
          agentId: req.user.id,
          agentName: req.user.name,
          onsiteMethod: methodMatch,
          externalReference: cleanRef,
          amount_cents: order.total_cents,
          receiptNumber,
        },
        ipAddress: req.ip,
      });

      const payment = await tx.queryOne('SELECT * FROM payments WHERE id = $1', [payId]);
      const tickets = await tx.queryAll('SELECT * FROM tickets WHERE order_id = $1', [order.id]);
      return { order: updatedOrder, payment, tickets };
    });

    const deliveries = await dispatchOrderDeliveries(db, result.order.id, resolvePublicOrigin(req));
    res.json({ ...result, deliveries });
  } catch (err) {
    const { status, message } = resolveHttpError(err);
    res.status(status).json({ error: message });
  }
});

export default router;
